import type { BlType } from './strings/bl'

/**
 * The frozen set of printed values for one BL version.
 *
 * The renderer reads ONLY from here -- never from the booking, the masters or
 * the store. That is what makes an issued BL immutable: editing the booking
 * afterwards cannot reach a snapshot that was already written, so reprinting
 * version 2 a year later produces exactly what was sent.
 *
 * While the BL is a Draft the snapshot is rebuilt from the booking on every
 * render, so a draft tracks the booking live. On Issue it is written to
 * document_versions and never rebuilt.
 */
/**
 * One row of the container attach sheet.
 *
 * SOC (shipper-owned container) has no column in container_details today, so
 * it defaults to 'N' -- the overwhelmingly common case for an NVOCC moving
 * carrier-owned boxes. It is carried here as real data rather than hard-coded
 * in the template so adding the column later is a builder change, not a
 * template change.
 */
export interface ContainerSheetRow {
  containerNo: string
  size: string
  type: string
  soc: 'Y' | 'N'
  sealNo: string
  /** Pre-formatted to 3 decimals; totals are summed from the raw values. */
  grossWeight: string
  netWeight: string
  packages: string
  grossRaw: number
  netRaw: number
  packagesRaw: number
}

/**
 * What the Kinetic BL prints in its cargo block, laid out as on Kinetic's own BLs (Siddharth's BL KLSOHNSA000542, 21 Dec).
 * Only Kinetic BLs carry it; the frozen copy keeps it so a reprint is identical.
 */
export interface KlBlCargo {
  /** One block per container: number and fleet size-type ("GLDU2315538 20HD"), seal, gross weight, packages. */
  boxes: { no: string; sizeType: string; seal: string; gross: string; pkgs: string }[]
  /** "3x20FT GP CONTAINER/S", one line per size and type. */
  header: string[]
  /** The goods as entered (cargo description, or the commodity). */
  goods: string[]
  /** "HS CODE- 25151210", one per HS line. */
  hs: string[]
  /** Free days at destination and the carrier's clause, as on Kinetic's BLs. */
  clauses: string[]
  /** The goods column as edited on the BL (bls.current_fields.bl_edits), line by line; prints in place of the above. */
  middle?: string[]
}

/** A backside file in the company's own storage, and the sha256 it must have. */
export interface KlBacksideFile { path: string; sha256: string }

export interface BlSnapshot {
  blNumber: string
  blType: BlType
  printMode: 'Original' | 'Scan'
  shipmentReference: string

  /** Address blocks print as entered, newlines preserved. */
  consignor: string
  consignee: string
  notifyAddress: string
  deliveryAgent: string

  preCarriageBy: string
  portOfReceipt: string
  oceanVessel: string
  voyageNo: string
  portOfLoading: string
  portOfDischarge: string
  finalPortOfDelivery: string
  modeOfTransport: string
  routeOrTransshipment: string

  /** Left column of the cargo block: container no / seal / size-type. */
  marksAndNumbers: string
  /** Replaced by "AS PER ATTACHED CONTAINER SHEET" when the sheet is used. */
  useContainerSheet: boolean
  /** Rows for the container attach sheet, frozen with the rest. */
  containers: ContainerSheetRow[]
  packagesAndDescription: string
  grossWeightKgs: string
  /** Total net weight, printed under the gross weight as the real BLs do.
      Optional so a snapshot frozen before this existed still reads. */
  netWeightKgs?: string
  measurementM3: string

  freightTerms: string
  freightPayableAt: string
  placeAndDateOfIssue: string
  otherParticulars: string

  /** Kinetic only: the cargo block laid out as Kinetic's own BLs print it. */
  kl?: KlBlCargo
  /** Kinetic only: the shipped on board date, printed where the form says Freight Payable at (Siddharth, 21 Dec). */
  shippedOnBoardDate?: string
  /** Kinetic only: the backside page chosen in Company settings when this BL was made, by file and fingerprint. Absent = the page that is part of the ERP. */
  backside?: KlBacksideFile

  /** Company block, resolved from company_settings at snapshot time. */
  company: {
    legalName: string
    addressLines: string[]
    telEmailLine: string
    webLine: string
    mtoRegistration: string
    tagline: string
    /**
     * Signed URL for the logo artwork. When absent the BL typesets the brand
     * name instead, so the form is still complete -- just without the mark.
     */
    logoSrc?: string
  }
}

/** Fields that must be present before a non-Draft BL may be issued. */
export const BL_REQUIRED_FIELDS: { key: keyof BlSnapshot; label: string }[] = [
  { key: 'consignor', label: 'Shipper' },
  { key: 'consignee', label: 'Consignee' },
  { key: 'notifyAddress', label: 'Notify party' },
  { key: 'portOfLoading', label: 'Port of loading' },
  { key: 'portOfDischarge', label: 'Port of discharge' },
  { key: 'oceanVessel', label: 'Vessel' },
  { key: 'voyageNo', label: 'Voyage' },
  { key: 'marksAndNumbers', label: 'At least one container with seal' },
  { key: 'packagesAndDescription', label: 'Cargo description and packages' },
  { key: 'grossWeightKgs', label: 'Gross weight' },
  { key: 'freightTerms', label: 'Freight terms' },
]

/**
 * Returns the labels of the required fields that are still empty.
 *
 * Issue is blocked while this is non-empty; a Draft may be generated with
 * gaps, which is why this returns a list to show rather than a boolean.
 */
export function missingBlFields(snapshot: BlSnapshot): string[] {
  return BL_REQUIRED_FIELDS.filter((f) => {
    // The container column is satisfied by the attach sheet too -- the
    // containers are then listed there instead of in the BL body.
    // marksAndNumbers always prints: see BlFrontSheet. The attach sheet is
    // additional detail, not a replacement for the numbers on the face.
    const v = snapshot[f.key]
    return typeof v !== 'string' || v.trim() === ''
  }).map((f) => f.label)
}

/**
 * BL series + financial-year code + 6-digit sequence, e.g. KLMTD2627000531.
 *
 * The series is passed in, from company_settings.bl_series, because it used
 * to be the literal `KLNVO` -- the BOOKING prefix. A BL drew its number from
 * its own `nvocc_bl` counter but wore the booking series, so a BL on booking
 * KLNVO2627000025 came out numbered KLNVO2627000014: a string nothing could
 * distinguish from a booking reference, and one a booking will eventually
 * carry. Under spec v2 a booking has several BLs, so the collision would
 * have multiplied.
 *
 * The sequence comes from next_document_number() in Postgres, which
 * allocates atomically; this only formats it.
 */
export function formatBlNumber(series: string, fyCode: string, sequence: number): string {
  return `${series}${fyCode}${String(sequence).padStart(6, '0')}`
}

/** Used only when company_settings has no bl_series yet. Deliberately not
    the booking prefix, so a missing setting cannot recreate the collision. */
export const FALLBACK_BL_SERIES = 'KLMTD'

/** Financial year runs 1 April to 31 March. Mirrors public.fy_code(). */
export function fyCodeFor(date = new Date()): string {
  const y = date.getFullYear()
  const startYear = date.getMonth() + 1 >= 4 ? y : y - 1
  const two = (n: number) => String(n % 100).padStart(2, '0')
  return `${two(startYear)}${two(startYear + 1)}`
}
