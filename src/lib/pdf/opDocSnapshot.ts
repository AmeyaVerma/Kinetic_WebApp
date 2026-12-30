import { freeForCustomer } from '../klFreeDays'
import type { Booking } from '../types'
import { fmtDate, fmtWeight } from './format'

/**
 * The frozen printed values for the five operational documents (CRO, Onboard
 * Confirmation, CAN, Delivery Order, Off Loading Letter).
 *
 * One type rather than five: the documents overlap by roughly three quarters
 * -- company block, booking reference, vessel and voyage, the four ports,
 * the container list, shipper and consignee -- and five near-identical types
 * would drift apart under editing. Each template reads the subset it prints
 * and ignores the rest; the per-document fields are grouped and labelled
 * below so it stays obvious which document owns what.
 *
 * As with the BL, the renderer reads ONLY from a snapshot. A generated
 * document keeps printing what it said even after the booking, the depot
 * master or the company address changes.
 */

export type OpDocType = 'cro' | 'onboard' | 'can' | 'do' | 'offloading'

export interface DocCompany {
  /** Signed URL for the logo; printed at the head of every document. */
  logoSrc?: string
  legalName: string
  /** CRO and Off Loading print "Principal", which may differ in spelling. */
  principalName: string
  corporateAddress: string
  gstAddress: string
  tel: string
  email: string
  website: string
  /** Printed in the letterhead of the revised formats (17 Dec 2026); optional so older saved snapshots still read. */
  gstin?: string | null
  pan?: string | null
  cin?: string | null
}

export interface DocContainerRow {
  containerNo: string
  size: string
  type: string
  sealNo: string
  grossWeight: string
  netWeight: string
  packages: string
  /** Delivery Order: Laden or Empty. */
  status: string
  /** Off Loading Letter: entered per container, no auto rule. */
  acceptUpto: string
}

/** An address block resolved for printing, with the tax ids these docs show. */
export interface DocParty {
  name: string
  address: string
  gstin: string
  iec: string
  trn: string
  contactName: string
  email: string
  phone: string
}

export interface OpDocSnapshot {
  docType: OpDocType
  /** Stamped when the version is generated. */
  date: string
  company: DocCompany

  bookingRef: string
  /** Customer's own reference, distinct from bookingRef. */
  customerReference: string
  principal: string

  shipper: DocParty
  consignee: DocParty

  vessel: string
  voyage: string
  shippingLine: string
  terminal: string
  portOfReceipt: string
  pol: string
  pod: string
  finalDestination: string
  etd: string
  eta: string
  sob: string
  gateOpen: string
  gateCutOff: string

  commodity: string
  packages: string
  packageType: string
  netWeightKgs: string
  grossWeightKgs: string
  containers: DocContainerRow[]
  shipmentType: string
  shipmentTerms: string
  freeDays: string
  /** CRO only: after gate-in, at the port of loading */
  freeDaysPort?: string
  cfs: string

  hblNo: string
  hblDate: string
  mblNo: string
  mblDate: string

  igmNo: string
  igmDate: string
  itemNumber: string

  /** CRO ------------------------------------------------------------- */
  depotName: string
  depotAddress: string
  depotAttn: string
  depotPhone: string
  depotEmail: string
  /** Editable per CRO; seeded from the depot master's default lines. */
  instructions: string[]
  /** "2X20 GP" -- one CRO per equipment group. */
  equipmentGroup: string
  /** the CRO that was issued: its number, version and transporter. Empty when none is issued yet */
  croNo?: string
  croVersion?: number
  releasedTo?: string
  /** "-18 °C", for a reefer with a set temperature */
  setTemp?: string
  surveyorName: string
  surveyorAddress: string
  surveyorPhone: string
  validTill: string

  /** Delivery Order -------------------------------------------------- */
  doNumber: string
  doTo: string
  chaName: string
  arrivalDate: string
  destuffingType: string
  placeOfSurvey: string
  validUpto: string
  /** The depot the empties go back to; printed inside the terms bullet. */
  returnDepot: string

  /** Off Loading ------------------------------------------------------ */
  doType: string

  /** Onboard ----------------------------------------------------------- */
  printedBy: string
  sbNumber: string
  sbDate: string
}

/** Required before a document should be generated, per document. */
const REQUIRED: Record<OpDocType, { key: keyof OpDocSnapshot; label: string }[]> = {
  cro: [
    { key: 'depotName', label: 'Depot (To)' },
    { key: 'equipmentGroup', label: 'Equipment group' },
    { key: 'shipper', label: 'Shipper' },
    { key: 'pod', label: 'Port of discharge' },
    { key: 'validTill', label: 'Valid till date' },
  ],
  onboard: [
    { key: 'shipper', label: 'Shipper' },
    { key: 'consignee', label: 'Consignee' },
    { key: 'vessel', label: 'Vessel' },
    { key: 'sob', label: 'Shipped on board date' },
  ],
  can: [
    { key: 'consignee', label: 'Consignee' },
    { key: 'vessel', label: 'Vessel' },
    { key: 'pod', label: 'Port of discharge' },
    { key: 'hblNo', label: 'B/L number' },
    { key: 'eta', label: 'ETA' },
  ],
  do: [
    { key: 'chaName', label: 'CHA' },
    { key: 'validUpto', label: 'Valid upto date' },
    { key: 'consignee', label: 'Consignee' },
    { key: 'doNumber', label: 'DO number' },
    { key: 'igmNo', label: 'IGM number' },
    { key: 'hblDate', label: 'B/L date' },
    { key: 'returnDepot', label: 'Return depot' },
  ],
  offloading: [
    { key: 'depotName', label: 'Depot (To)' },
    { key: 'consignee', label: 'Consignee' },
  ],
}

/**
 * Required fields still empty. The five documents warn and allow generation
 * anyway (brief 8.3) -- unlike the BL, which blocks -- so this returns a
 * list to show rather than a gate.
 */
export function missingDocFields(snapshot: OpDocSnapshot): string[] {
  return REQUIRED[snapshot.docType]
    .filter((f) => {
      const v = snapshot[f.key]
      if (v && typeof v === 'object' && 'name' in v) return !(v as DocParty).name.trim()
      return typeof v !== 'string' || v.trim() === ''
    })
    .map((f) => f.label)
}

/** What to look at before the paper goes out, in whole sentences. Nothing here stops anybody. */
export function docNotes(s: OpDocSnapshot, booking: Booking, masters: ResolvedMasters, today: string): string[] {
  const out: string[] = [], boxes = s.containers, n = (v: string) => Number(v) || 0
  if (s.docType === 'cro') {
    if (!masters.cro) out.push('No CRO is issued on this booking yet, so this paper has no CRO number and shows the booking\'s own depot and dates. Issue it on Container info first.')
    else if (masters.cro.validUntil && masters.cro.validUntil.slice(0, 10) < today) out.push(`The valid-till date of this CRO, ${fmtDate(masters.cro.validUntil).replace(/-/g, '/')}, has passed. Re-issue it on Container info.`)
    return out
  }
  if (!boxes.length) out.push('No container numbers are on the booking yet.')
  if (s.docType === 'can') {
    if (booking.etd && booking.etd.slice(0, 10) > today && !booking.shippedOnBoard) out.push('The ship has not sailed yet.')
    if (/to be confirmed/i.test(s.freeDays)) out.push('The free days are not checked yet, so the notice says "To be confirmed". Check them on Container info.')
  }
  if (s.docType === 'offloading') {
    if (boxes.some((b) => !b.acceptUpto)) out.push('"Accept up to" is blank for containers with no last free day yet. It fills in once they are discharged and the free days are checked.')
    return out
  }
  for (const [k, typed, word] of [['grossWeight', booking.grossWeightKg, 'gross'], ['netWeight', booking.netWeightKg, 'net']] as const) {
    if (!boxes.length || (k === 'netWeight' && s.docType === 'do')) continue
    const none = boxes.filter((b) => !(n(b[k]) > 0)).length, sum = boxes.reduce((a, b) => a + n(b[k]), 0), kg = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 3 })
    if (none && (sum || k === 'grossWeight')) out.push(`${none} of ${boxes.length} containers ${none === 1 ? 'has' : 'have'} no ${word} weight.`)
    else if (sum && Number(typed) > 0 && Math.abs(sum - Number(typed)) > 0.5) out.push(`The containers add up to ${kg(sum)} kg ${word}, the booking says ${kg(Number(typed))} kg. The paper prints the containers' total. Correct the wrong one.`)
  }
  return out
}

/** Groups a booking's containers into equipment groups: "2X20", "1X40". */
export function equipmentGroups(booking: Booking): { code: string; size: string; count: number }[] {
  const details = booking.containerDetails ?? []
  const counts = new Map<string, number>()
  for (const d of details) {
    const size = (d.containerType ?? booking.containerType ?? '').match(/\d{2}/)?.[0]
    if (!size) continue
    counts.set(size, (counts.get(size) ?? 0) + 1)
  }
  if (counts.size === 0 && booking.containerType) {
    const size = booking.containerType.match(/\d{2}/)?.[0]
    if (size) counts.set(size, booking.containerQty || 1)
  }
  return [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([size, count]) => ({ code: count + 'X' + size, size, count }))
}

/** Master records resolved for this booking, so the builder can print them. */
export interface ResolvedMasters {
  /** The CRO that is out (Container info). The paper prints this one, never the booking's own older values. */
  cro?: LiveCro | null
  /** the first container's arrival or discharge, when the booking has no arrival date typed */
  arrivedOn?: string | null
  /** last free day by container number, once the free days are checked */
  lastFree?: Record<string, string>
  depot?: DepotRecord | null
  returnDepot?: DepotRecord | null
  surveyor?: { name: string; address_line1?: string; address_line2?: string; city?: string; phone?: string } | null
  cha?: { name: string } | null
}

export interface LiveCro { no: string; version: number; qty: number; sizeGroup: string; validUntil: string | null; releasedTo: string; freeDays: number | null; depot: DepotRecord | null }
/** "2X40RF": what the CRO releases, as its own number has it, with the box type */
export const croGroup = (c: LiveCro) => (c.sizeGroup ? `${c.qty}X${c.sizeGroup}` : '')

/** The CRO number with its version, said once: a re-issued number ends in "_V2" already. */
export const croNoWithVersion = (no: string, version = 1, join = ' version ') => (version > 1 && !new RegExp(`_V${version}$`, 'i').test(no) ? `${no}${join}${version}` : no)

export interface DepotRecord {
  name: string
  address_line1?: string
  address_line2?: string
  city?: string
  state?: string
  pin_code?: string
  attn_name?: string
  phone?: string
  email?: string
  default_instructions?: string[]
}

export interface BuildOpDocInput {
  docType: OpDocType
  booking: Booking
  company: DocCompany
  /** CRO only: which equipment group this document covers. */
  equipmentGroup?: string
  printedBy?: string
  /** Depot, surveyor and CHA records the booking points at. */
  masters?: ResolvedMasters
}

/**
 * Builds printed values from the booking alone.
 *
 * There is no per-document override: a document never holds its own copy of
 * a value. Anything printed here comes from a booking field or a master
 * record the booking points at, so correcting a document means correcting
 * the booking — and the correction then shows on every document that uses
 * it, instead of on the one PDF somebody happened to retype.
 */
export function buildOpDocSnapshot({
  docType,
  booking,
  company,
  equipmentGroup = '',
  printedBy = '',
  masters = {},
}: BuildOpDocInput): OpDocSnapshot {
  const rows: DocContainerRow[] = (booking.containerDetails ?? [])
    .filter((d) => (d.containerNo ?? '').trim() !== '')
    .map((d) => ({
      containerNo: (d.containerNo ?? '').toUpperCase(),
      size: (d.containerType ?? '').match(/\d{2}/)?.[0] ?? '',
      type: (d.containerType ?? '').replace(/\d{2}\s*(ft|')?/i, '').trim().toUpperCase(),
      sealNo: (d.sealNo ?? '').toUpperCase(),
      grossWeight: d.grossWeight ? fmtWeight(d.grossWeight) : '',
      netWeight: d.netWeight ? fmtWeight(d.netWeight) : '',
      packages: d.noOfPkgs ?? '',
      status: d.emptyLaden ?? 'Laden',
      acceptUpto: docType === 'offloading' ? fmtDate(masters.lastFree?.[(d.containerNo ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()]) : '',
    }))
  // one weight on one page: the boxes' total when every box has one, else what is typed on the booking
  const total = (k: 'grossWeight' | 'netWeight') => (rows.length && rows.every((r) => Number(r[k]) > 0) ? rows.reduce((a, r) => a + Number(r[k]), 0) : null)
  const cro = docType === 'cro' ? masters.cro ?? null : null
  const depot = cro ? cro.depot ?? masters.depot : docType === 'offloading' ? masters.returnDepot ?? masters.depot : masters.depot

  const emptyParty: DocParty = {
    name: '',
    address: '',
    gstin: '',
    iec: '',
    trn: '',
    contactName: '',
    email: '',
    phone: '',
  }

  const base: OpDocSnapshot = {
    docType,
    date: fmtDate(new Date()),
    company,

    bookingRef: booking.bookingRef ?? '',
    customerReference: booking.customerReference ?? '',
    principal: company.principalName,

    // shipper/consignee are plain text on bookings today, so the address and
    // tax ids cannot be resolved until the party links exist.
    shipper: { ...emptyParty, name: booking.shipper ?? '' },
    consignee: { ...emptyParty, name: booking.consignee ?? '' },

    vessel: booking.vesselName ?? '',
    voyage: booking.voyageNo ?? '',
    shippingLine: booking.shippingLine ?? '',
    terminal: booking.terminal ?? '',
    portOfReceipt: booking.portOfReceipt ?? '',
    pol: booking.pol ?? '',
    pod: booking.pod ?? '',
    finalDestination: booking.finalPlaceOfDischarge ?? '',
    etd: fmtDate(booking.etd),
    eta: fmtDate(booking.eta || (docType === 'can' ? booking.arrivalDate || masters.arrivedOn : null)),
    sob: fmtDate(booking.shippedOnBoard),
    gateOpen: fmtDate(booking.plannedGateOpen),
    gateCutOff: fmtDate(booking.plannedGateClose),

    // The one value Siddharth wants typed by hand; falls back to the
    // booking's commodity when it has not been written.
    commodity: booking.cargoDescription || booking.commodity || '',
    packages: booking.packages ? String(booking.packages) : '',
    packageType: booking.packageType ?? '',
    netWeightKgs: fmtWeight(total('netWeight') ?? (booking.netWeightKg || null)),
    grossWeightKgs: fmtWeight(total('grossWeight') ?? (booking.grossWeightKg || null)),
    containers: rows,
    shipmentType: booking.shipmentType ?? 'FCL',
    shipmentTerms: booking.shipmentTerms ?? '',
    // CRO: the type on it, empty pick-up to gate-in. Arrival notice and onboard confirmation (it has sailed): at destination
    freeDays: cro && cro.freeDays !== null ? String(cro.freeDays) : docType === 'cro' ? (booking.freeDays ? freeForCustomer(booking, 'p', equipmentGroup) : String(booking.freeDaysOrigin || '')) : freeForCustomer(booking, booking.direction === 'Import' || docType === 'onboard' ? 't' : 'o'),
    freeDaysPort: docType === 'cro' && booking.freeDays ? freeForCustomer(booking, 'o', equipmentGroup) : '',
    cfs: booking.cfs ?? '',

    hblNo: booking.hblNo ?? '',
    hblDate: fmtDate(booking.hblDate),
    mblNo: booking.mblNo ?? '',
    mblDate: fmtDate(booking.mblDate),

    igmNo: booking.igmNo ?? '',
    igmDate: fmtDate(booking.igmDate),
    itemNumber: booking.itemNumber ?? '',

    depotName: depot?.name ?? '',
    depotAddress: depotAddress(depot),
    depotAttn: depot?.attn_name ?? '',
    depotPhone: depot?.phone ?? '',
    depotEmail: depot?.email ?? '',
    instructions: depot?.default_instructions ?? [],
    equipmentGroup: (cro && croGroup(cro)) || equipmentGroup,
    croNo: cro?.no ?? '',
    croVersion: cro?.version,
    releasedTo: cro?.releasedTo ?? '',
    setTemp: booking.reeferSetTempC === null || booking.reeferSetTempC === undefined ? '' : `${booking.reeferSetTempC} °C`,
    surveyorName: masters.surveyor?.name ?? '',
    surveyorAddress: [masters.surveyor?.address_line1, masters.surveyor?.address_line2, masters.surveyor?.city]
      .filter(Boolean)
      .join(', '),
    surveyorPhone: masters.surveyor?.phone ?? '',
    validTill: fmtDate(cro ? cro.validUntil : booking.croValidTill),

    // O2: defaults to the booking reference, editable per DO.
    // O2: the DO number defaults to the booking reference until a separate
    // series is confirmed, and is set on the booking rather than the document.
    doNumber: booking.doNumber || booking.bookingRef || '',
    doTo: booking.doTo || 'THE MANAGER',
    chaName: masters.cha?.name ?? '',
    arrivalDate: fmtDate(booking.arrivalDate || masters.arrivedOn || booking.eta),
    destuffingType: booking.destuffingType ?? '',
    placeOfSurvey: booking.placeOfSurvey ?? '',
    validUpto: fmtDate(booking.doValidUpto),
    returnDepot: [masters.returnDepot?.name, depotAddress(masters.returnDepot)]
      .filter(Boolean)
      .join(', '),

    doType: booking.doType ?? '',

    printedBy,
    sbNumber: booking.sbNumber ?? '',
    sbDate: fmtDate(booking.sbDate),
  }

  return base
}

/** Depot block as the CRO, DO and Off Loading Letter print it. */
function depotAddress(d?: DepotRecord | null): string {
  if (!d) return ''
  return [d.address_line1, d.address_line2, [d.city, d.state].filter(Boolean).join(', '), d.pin_code]
    .filter(Boolean)
    .join('\n')
}
