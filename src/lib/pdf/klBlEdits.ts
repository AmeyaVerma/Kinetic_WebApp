import type { BlSnapshot, ContainerSheetRow, KlBlCargo } from './blSnapshot'
import { placeOf } from './blRoute.ts'
import { fmtDate } from './format.ts'
import { KL_SAID_TO_CONTAIN, KL_WRAP, klMiddleLines, sizeAndType, wrapText } from './klBlCargo.ts'

/**
 * What is typed on one BL (Siddharth, 21 Dec: "the bl details like consignee shipper notify party description containers,
 * etc etc should be editable so to order of etc etc can be edited by us"; 25 Dec: ship, route, date and weights too).
 *
 * Kept on that BL's row (bls.current_fields.bl_edits), never written back to the booking. A field left out prints from
 * the booking as before. Typed while the BL is a draft; once issued, changes go through an amendment.
 */
export interface BlEdits {
  consignor?: string
  consignee?: string
  notifyAddress?: string
  /** "LUK / LUK623": the vessel, a slash, the voyage. */
  vesselVoyage?: string
  portOfLoading?: string
  portOfDischarge?: string
  portOfReceipt?: string
  finalPort?: string
  preCarriage?: string
  transhipment?: string
  deliveryAgent?: string
  /** YYYY-MM-DD, or '' when the booking's date was taken off this BL. */
  shippedOnBoard?: string
  /** The goods column as it prints: count line, SAID TO CONTAIN, goods, HS codes and clauses. */
  description?: string
  /** One row per container: number, size-type, seal, gross weight, packages. */
  boxes?: KlBlCargo['boxes']
  grossWeight?: string
  netWeight?: string
  measurement?: string
}
export type BlTextKey = Exclude<keyof BlEdits, 'boxes'>
export type BlBox = KlBlCargo['boxes'][number]

export const BL_TEXT_KEYS: BlTextKey[] = ['consignor', 'consignee', 'notifyAddress', 'vesselVoyage', 'portOfLoading', 'portOfDischarge', 'portOfReceipt', 'finalPort', 'preCarriage', 'transhipment', 'deliveryAgent', 'shippedOnBoard', 'description', 'grossWeight', 'netWeight', 'measurement']
export const BL_EDIT_KEYS: (keyof BlEdits)[] = [...BL_TEXT_KEYS, 'boxes']

/** The edits stored on a BL row, cleaned of anything that is not an edit. */
export function readBlEdits(currentFields: unknown): BlEdits {
  const raw = (currentFields as { bl_edits?: unknown } | null)?.bl_edits
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const out: BlEdits = {}
  // the shipped on board date is the ETD at the port of loading and is not typed on a BL (SQL 4074); one typed before is not read
  for (const k of BL_TEXT_KEYS) if (k !== 'shippedOnBoard' && typeof r[k] === 'string') out[k] = r[k] as string
  if (Array.isArray(r.boxes)) {
    out.boxes = (r.boxes as Record<string, unknown>[]).map((b) => ({
      no: String(b?.no ?? ''),
      sizeType: String(b?.sizeType ?? ''),
      seal: String(b?.seal ?? ''),
      gross: String(b?.gross ?? ''),
      pkgs: String(b?.pkgs ?? ''),
    }))
  }
  return out
}

/** Whether anything is edited. */
export function hasBlEdits(e: BlEdits): boolean {
  return BL_EDIT_KEYS.some((k) => e[k] !== undefined)
}

const isoOf = (ddmmyyyy: string | undefined): string => {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(ddmmyyyy ?? '')
  return m ? `${m[3]}-${m[2]}-${m[1]}` : ''
}

/** The text each field shows before any edit: what prints from the booking. */
export function blEditDefaults(s: BlSnapshot): Required<BlEdits> {
  return {
    consignor: s.consignor,
    consignee: s.consignee,
    notifyAddress: s.notifyAddress,
    vesselVoyage: [s.oceanVessel, s.voyageNo].filter(Boolean).join(' / '),
    portOfLoading: s.portOfLoading,
    portOfDischarge: s.portOfDischarge,
    portOfReceipt: s.portOfReceipt,
    finalPort: s.finalPortOfDelivery,
    preCarriage: s.preCarriageBy,
    transhipment: s.routeOrTransshipment,
    deliveryAgent: s.deliveryAgent,
    shippedOnBoard: isoOf(s.shippedOnBoardDate),
    description: s.kl ? klMiddleLines(s.kl).join('\n') : s.packagesAndDescription,
    boxes: s.kl ? s.kl.boxes.map((b) => ({ ...b })) : [],
    grossWeight: s.grossWeightKgs,
    netWeight: s.netWeightKgs ?? '',
    measurement: s.measurementM3,
  }
}

const num = (v: string | undefined): number => {
  const n = Number(String(v ?? '').replace(/,/g, ''))
  return Number.isFinite(n) ? n : 0
}

/** "3x40FT HC CONTAINER/S", one line per size and type, from the containers as typed. A container of the booking whose type was not changed here counts under the booking's
 *  own type (GP), as the untouched BL counts it, and not under the fleet's (HD) that stands beside its number. */
function countLines(boxes: BlBox[], s: BlSnapshot): string[] {
  const fleet = new Map((s.kl?.boxes ?? []).map((b) => [b.no, b.sizeType])), own = new Map(s.containers.map((c) => [c.containerNo, `${c.size} ${c.type}`.trim()]))
  const n = new Map<string, number>()
  for (const b of boxes) {
    const no = b.no.trim().toUpperCase(), t = sizeAndType(fleet.get(no) === b.sizeType && own.get(no) || b.sizeType)
    const key = [(t.size ? t.size + "'" : ''), t.type].filter(Boolean).join(' ')
    n.set(key, (n.get(key) ?? 0) + 1)
  }
  return [...n.entries()].map(([k, c]) => c + 'x' + (k ? k + ' ' : '') + 'CONTAINER/S')
}
const typesOf = (boxes: BlBox[]) => boxes.map((b) => b.sizeType.trim().toUpperCase()).sort().join('|')

/** The same BL as a Draft: marked so, and without a date of issue. */
export const asDraft = (s: BlSnapshot): BlSnapshot => ({ ...s, blType: 'Draft', placeAndDateOfIssue: s.placeAndDateOfIssue.replace(/\s*\d{2}-\d{2}-\d{4}$/, '') })

/** The snapshot with this BL's edits laid over it. */
export function applyBlEdits(s: BlSnapshot, e: BlEdits | null | undefined): BlSnapshot {
  if (!e || !hasBlEdits(e)) return s
  const out: BlSnapshot = { ...s }
  if (e.consignor !== undefined) out.consignor = e.consignor
  if (e.consignee !== undefined) out.consignee = e.consignee
  if (e.notifyAddress !== undefined) out.notifyAddress = e.notifyAddress
  if (e.vesselVoyage !== undefined) {
    const at = e.vesselVoyage.indexOf('/')
    out.oceanVessel = (at < 0 ? e.vesselVoyage : e.vesselVoyage.slice(0, at)).trim()
    out.voyageNo = at < 0 ? '' : e.vesselVoyage.slice(at + 1).trim()
  }
  if (e.portOfLoading !== undefined) out.portOfLoading = e.portOfLoading
  if (e.portOfDischarge !== undefined) out.portOfDischarge = e.portOfDischarge
  if (e.portOfReceipt !== undefined) out.portOfReceipt = e.portOfReceipt
  if (e.finalPort !== undefined) out.finalPortOfDelivery = e.finalPort
  if (e.preCarriage !== undefined) out.preCarriageBy = e.preCarriage
  if (e.transhipment !== undefined) out.routeOrTransshipment = e.transhipment
  if (e.deliveryAgent !== undefined) out.deliveryAgent = e.deliveryAgent
  if (e.grossWeight !== undefined) out.grossWeightKgs = e.grossWeight
  if (e.netWeight !== undefined) out.netWeightKgs = e.netWeight
  if (e.measurement !== undefined) out.measurementM3 = e.measurement
  // The place of issue is the port of loading, and the date of issue is the shipped on board date (buildBlSnapshot).
  if (e.shippedOnBoard !== undefined || e.portOfLoading !== undefined) {
    const [, place, date] = /^(.*?)\s*(\d{2}-\d{2}-\d{4})?$/.exec(s.placeAndDateOfIssue) ?? ['', s.placeAndDateOfIssue, '']
    if (e.shippedOnBoard !== undefined) out.shippedOnBoardDate = fmtDate(e.shippedOnBoard)
    // a Draft has no date there; any other BL shows the date typed here, also before it is issued
    const on = date || s.blType !== 'Draft' ? (e.shippedOnBoard === undefined ? date : fmtDate(e.shippedOnBoard)) : ''
    out.placeAndDateOfIssue = [e.portOfLoading !== undefined ? placeOf(e.portOfLoading) || place : place, on].filter(Boolean).join(' ')
  }
  if (s.kl) {
    const kl: KlBlCargo = { ...s.kl }
    if (e.boxes !== undefined) {
      kl.boxes = e.boxes.filter((b) => b.no.trim() || b.seal.trim())
      // The count line follows the containers typed here; when only a seal or a weight was typed it stays as the booking has it.
      if (typesOf(kl.boxes) !== typesOf(s.kl.boxes)) kl.header = countLines(kl.boxes, s)
      out.marksAndNumbers = kl.boxes.map((b) => [b.no, b.seal, b.sizeType].filter(Boolean).join(' / ')).join('\n')
      const was = new Map(s.containers.map((c) => [c.containerNo, c]))
      out.containers = kl.boxes.map((b): ContainerSheetRow => {
        const t = sizeAndType(b.sizeType), old = was.get(b.no.trim().toUpperCase())
        return {
          containerNo: b.no.trim().toUpperCase(), size: t.size ? t.size + "'" : '', type: t.type, soc: old?.soc ?? 'N', sealNo: b.seal.trim().toUpperCase(),
          grossWeight: num(b.gross) ? num(b.gross).toFixed(3) : '', netWeight: old?.netWeight ?? '', packages: num(b.pkgs) ? String(num(b.pkgs)) : '',
          grossRaw: num(b.gross), netRaw: old?.netRaw ?? 0, packagesRaw: num(b.pkgs),
        }
      })
    }
    if (e.description !== undefined) {
      // Long lines wrap to the column; blank lines stay, as they space the column out.
      kl.middle = e.description
        .replace(/\r/g, '')
        .replace(/\n+$/, '')
        .split('\n')
        .flatMap((l) => (l.trim() ? wrapText(l, KL_WRAP.goods) : ['']))
    }
    out.kl = kl
  } else if (e.description !== undefined) {
    out.packagesAndDescription = e.description
  }
  return out
}

/** Lines of an edited goods column that print in regular weight: the fixed wording and the clauses. */
export function klPlainLines(k: KlBlCargo): Set<string> {
  return new Set([...KL_SAID_TO_CONTAIN, ...k.clauses])
}
