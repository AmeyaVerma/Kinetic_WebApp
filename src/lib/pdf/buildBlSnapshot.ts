import type { Booking, ContainerLineItem } from '../types'
import type { BlSnapshot, ContainerSheetRow } from './blSnapshot'
import { packageLine } from '../packageTypes'
import type { BlType } from './strings/bl'
import { fmtDate, fmtWeight } from './format'
import { consigneeBox, notifyBox, placeOf, vesselAndRoute } from './blRoute'
import { klCargo, partyBlock } from './klBlCargo'
import { mixedDays } from '../klFreeDays'
import { applyBlEdits, type BlEdits } from './klBlEdits'
export { consigneeBox, notifyBox, placeOf, vesselAndRoute, isTranshipped } from './blRoute'

/**
 * Company values the snapshot freezes alongside the booking data. Sourced
 * from company_settings so a later address change does not alter an issued
 * BL.
 */
export interface CompanySettingsLite {
  legal_name: string
  tagline: string
  corporate_address: string
  tel: string
  email: string
  website: string
  mto_registration: string
  place_of_issue: string
}

/**
 * Builds the printed values for a BL from a booking.
 *
 * Called on every render while the BL is a Draft (so the draft tracks the
 * booking live) and exactly once on Issue, where the result is written to
 * document_versions and never rebuilt.
 */
export function buildBlSnapshot({
  booking,
  company,
  blNumber,
  blType,
  printMode,
  useContainerSheet,
  issuedAt,
  logoSrc,
  deliveryAgent,
  hsLines,
  overrides,
  edits,
  portNames,
  kinetic,
}: {
  booking: Booking
  company: CompanySettingsLite
  blNumber: string
  blType: BlType
  printMode: 'Original' | 'Scan'
  useContainerSheet: boolean
  /** Stamped on Issue; a Draft leaves the issue box empty. */
  issuedAt?: string | null
  /** Signed URL for the logo, when it has been uploaded. */
  logoSrc?: string
  /** The POD agent from the Agents master, already formatted for the box.
      Never typed on the BL: it comes from the booking's Parties tab. */
  deliveryAgent?: string
  /** The booking's HS lines, printed under the cargo. */
  hsLines?: { code: string; cargo: string }[]
  /** Fields edited on the BL itself. They never write back to the booking. */
  overrides?: Partial<BlSnapshot>
  /** Edits typed on this BL (bls.current_fields.bl_edits): parties, goods column, containers. */
  edits?: BlEdits | null
  /** Port names by sea_ports id, so a transhipment leg's port can print. */
  portNames?: Record<string, string>
  /** Kinetic: lay the BL out as Kinetic's own BLs (party addresses from the Parties master, the fleet's size-type on
      each container). Absent for every other company. */
  kinetic?: {
    /** Address from the Parties master, by party name in upper case. */
    partyAddresses?: Record<string, string>
    /** Fleet size-type by container number ("20HD"). */
    fleetTypes?: Record<string, string>
    /** siddharth, 30 Dec: place of issue is Mumbai for an Indian port of loading, else the port of loading */
    polInIndia?: boolean
  }
}): BlSnapshot {
  const lines = containerLines(booking)
  const route = vesselAndRoute(booking, portNames)

  const base: BlSnapshot = {
    blNumber,
    blType,
    // Spec F15. Scan Copy is a photocopy of an ORIGINAL, so it means nothing
    // on a Draft, Telex or Seaway BL. The mode was stored on the BL and kept
    // applying after the type changed, which turned every later type black
    // and white until someone switched back to Original and turned it off --
    // and the control is only shown on Original, so there was no way to see
    // what was wrong. Derived here instead of trusted, so the type always
    // wins.
    printMode: blType === 'Original' ? printMode : 'Original',
    shipmentReference: booking.bookingRef ?? '',

    consignor: booking.shipper ?? '',
    consignee: consigneeBox(booking),
    notifyAddress: notifyBox(booking),
    // Resolved from the booking's POD agent by the caller, which reads the
    // Agents master; the id alone is not printable.
    deliveryAgent: deliveryAgent ?? '',

    preCarriageBy: booking.preCarriageBy ?? '',
    portOfReceipt: booking.portOfReceipt ?? '',
    oceanVessel: route.vessel,
    voyageNo: route.voyage,
    portOfLoading: booking.pol ?? '',
    portOfDischarge: booking.pod ?? '',
    finalPortOfDelivery: booking.finalPlaceOfDischarge ?? '',
    modeOfTransport: 'Sea',
    // The PLACE of transhipment (the port where the next vessel loads), from the vessel legs. It used to print the
    // transshipment agent's name, which is not a place, and ignored the legs.
    routeOrTransshipment: route.transhipment,

    marksAndNumbers: lines.marks,
    useContainerSheet,
    containers: buildContainerRows(booking),
    packagesAndDescription: [describeCargo(booking), ...(hsLines ?? []).map((h) => 'HS CODE ' + h.code + (h.cargo ? ' - ' + h.cargo.toUpperCase() : ''))]
      .filter(Boolean)
      .join('\n'),
    grossWeightKgs: lines.grossTotal,
    netWeightKgs: netTotal(booking),
    measurementM3: booking.measurementM3 ? String(booking.measurementM3) : '',

    freightTerms: booking.freightTerms ?? '',
    freightPayableAt: booking.freightPayableAt ?? '',
    // The blank format stamps place and date only when the BL is issued.
    // As on the real BLs: the place is the port of loading ("SOHAR", not the
    // company's office) and the date is the shipped-on-board date, falling back
    // to the day of issue when that has not been entered yet.
    placeAndDateOfIssue: issuedAt
      ? [
          placeOf(booking.pol) || company.place_of_issue,
          fmtDate(booking.shippedOnBoard || issuedAt),
        ]
          .filter(Boolean)
          .join(' ')
      : '',
    otherParticulars: booking.otherParticulars ?? '',

    company: {
      legalName: company.legal_name,
      tagline: company.tagline,
      addressLines: splitAddress(company.corporate_address),
      telEmailLine: 'TEL: ' + company.tel + '  EMAIL: ' + company.email.toUpperCase(),
      webLine: 'WEB : ' + company.website.toUpperCase(),
      mtoRegistration: company.mto_registration,
      logoSrc,
    },
  }

  if (kinetic) {
    const addr = (name: string) => kinetic.partyAddresses?.[name.trim().toUpperCase()]
    const consignee = consigneeBox(booking)
    const notify = notifyBox(booking)
    Object.assign(base, {
      consignor: partyBlock(booking.shipper ?? '', addr(booking.shipper ?? '')),
      consignee: partyBlock(consignee, addr(consignee)),
      notifyAddress: partyBlock(notify, addr(notify)),
      // 21 Dec, his pick: the Freight Payable at box becomes Shipped on Board Date.
      // 30 Dec: the shipped on board date and the date of issue are always the ETD at the port of loading.
      shippedOnBoardDate: fmtDate(booking.etd?.slice(0, 10)),
      // Kinetic's BLs leave Mode / Means of Transport empty.
      modeOfTransport: '',
      // The place prints from the draft on, as on Kinetic's draft BLs. The date of issue is the shipped on board date: any BL but a Draft shows it as soon as it is known.
      placeAndDateOfIssue: [kinetic.polInIndia ? 'MUMBAI' : placeOf(booking.pol) || company.place_of_issue, issuedAt || blType !== 'Draft' ? fmtDate(booking.etd?.slice(0, 10) || issuedAt) : '']
        .filter(Boolean)
        .join(' '),
      kl: klCargo({
        // Older bookings carry only the flat list of numbers.
        containers: (booking.containerDetails ?? []).some((d) => (d.containerNo ?? '').trim())
          ? (booking.containerDetails ?? [])
          : (booking.containerNos ?? []).map((n) => ({ containerNo: n, containerType: booking.containerType, sealNo: booking.sealNo })),
        bookingType: booking.containerType,
        fleetTypes: kinetic.fleetTypes,
        goods: (booking.cargoDescription || booking.commodity || '').trim(),
        hsCodes: (hsLines ?? []).map((h) => h.code),
        freeDaysDest: booking.freeDaysDest,
        freeDaysMixed: mixedDays(booking, 't'),
        pod: booking.pod,
      }),
    } satisfies Partial<BlSnapshot>)
  }

  return applyBlEdits({ ...base, ...overrides }, edits)
}

/**
 * Net weight for the weight column: the containers' own net weights when they
 * have been entered, otherwise the booking's. Empty when neither exists, so
 * the BL prints no net line rather than a made-up one.
 */
function netTotal(booking: Booking): string {
  const filled = (booking.containerDetails ?? []).filter((d) => (d.containerNo ?? '').trim() !== '')
  const total = filled.reduce((a, d) => a + num(d.netWeight), 0)
  return total > 0 ? fmtWeight(total) : positiveWeight(booking.netWeightKg)
}

/**
 * The container column: one line per container, "number / seal / size-type",
 * plus the gross-weight total for the weight column.
 *
 * Falls back to the flat containerNos list when containerDetails has not been
 * filled in -- older bookings only carry the flat array.
 */
function containerLines(booking: Booking): { marks: string; grossTotal: string } {
  const details: ContainerLineItem[] = booking.containerDetails ?? []
  const filled = details.filter((d) => (d.containerNo ?? '').trim() !== '')

  if (filled.length > 0) {
    const marks = filled
      .map((d) =>
        [d.containerNo, d.sealNo, d.containerType].filter(Boolean).join(' / '),
      )
      .join('\n')
    const total = filled.reduce((a, d) => a + num(d.grossWeight), 0)
    return {
      marks,
      grossTotal: total > 0 ? fmtWeight(total) : positiveWeight(booking.grossWeightKg),
    }
  }

  const nos = (booking.containerNos ?? []).filter(Boolean)
  const marks = nos.length
    ? nos.map((n) => [n, booking.sealNo, booking.containerType].filter(Boolean).join(' / ')).join('\n')
    : ''
  return { marks, grossTotal: positiveWeight(booking.grossWeightKg) }
}

/**
 * Rows for the container attach sheet, one per container with a number.
 *
 * Containers without a number are skipped rather than printed blank: the
 * sheet's totals row states a container count, and counting empty
 * placeholder rows would overstate the shipment.
 */
function buildContainerRows(booking: Booking): ContainerSheetRow[] {
  const details = booking.containerDetails ?? []
  return details
    .filter((d) => (d.containerNo ?? '').trim() !== '')
    .map((d) => {
      const { size, type } = splitSizeType(d.containerType ?? '', booking)
      const gross = num(d.grossWeight)
      const net = num(d.netWeight)
      const pkgs = num(d.noOfPkgs)
      return {
        containerNo: (d.containerNo ?? '').toUpperCase(),
        size,
        type,
        // No SOC column exists in container_details yet; carrier-owned is
        // the normal case for this trade. See ContainerSheetRow.
        soc: 'N' as const,
        sealNo: (d.sealNo ?? '').toUpperCase(),
        grossWeight: gross ? fmtWeight(gross) : '',
        netWeight: net ? fmtWeight(net) : '',
        packages: pkgs ? String(pkgs) : '',
        grossRaw: gross,
        netRaw: net,
        packagesRaw: pkgs,
      }
    })
}

/**
 * The sample sheet prints size and type in separate columns ("20'" / "HD")
 * while the booking stores one string ("20 ft dry", "40 ft OT"). Split on the
 * leading digits; whatever follows is the type, upper-cased.
 *
 * Imperfect by nature -- the type strings are free-ish text -- so anything
 * unrecognised falls back to the booking's own containerType rather than
 * printing an empty column.
 */
function splitSizeType(raw: string, booking: Booking): { size: string; type: string } {
  const source = raw.trim() || booking.containerType || ''
  const m = source.match(/^\s*(\d{2})\s*(?:ft|')?\s*(.*)$/i)
  if (!m) return { size: '', type: source.toUpperCase() }
  const rest = m[2].trim().toUpperCase()
  return { size: m[1] + "'", type: rest }
}

/** "100 CARTONS\nGENERAL CARGO" -- packages and kind, then the commodity. */
function describeCargo(booking: Booking): string {
  const count = booking.packages
  const head = packageLine(count, booking.packageType)
  // cargoDescription is the one value Siddharth wants typed by hand, so it
  // wins over the booking's commodity wherever it has been written.
  const described = (booking.cargoDescription || booking.commodity || '').trim()
  return [head, described].filter((x) => x && x !== ',').join('\n')
}

function splitAddress(address: string): string[] {
  // The blank format prints the corporate address over four short lines
  // rather than wrapping one long one.
  return address
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .reduce<string[]>((lines, part) => {
      const last = lines[lines.length - 1]
      if (last && (last + ', ' + part).length <= 52) {
        lines[lines.length - 1] = last + ', ' + part
      } else {
        lines.push(part)
      }
      return lines
    }, [])
    .map((l) => l.toUpperCase())
}

/** A weight to print, or nothing: a zero weight is a blank on the booking, never "0.000" on a BL. */
function positiveWeight(v: unknown): string {
  return num(v) > 0 ? fmtWeight(num(v)) : ''
}

function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}
