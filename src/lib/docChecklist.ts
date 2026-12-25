import { SLOTS, type DocFile, type SlotKey } from './ffDocs'
import { isRksCompany } from './company'
import type { FfShipment } from './types'

/**
 * R5e: the documents each kind of RKS booking lists, in lifecycle order, and which are mandatory before the shipment can be closed.
 * Spec section 6 and the 8 Dec decisions (section 19). The list shows the slots of the shared store (ff_doc_files): a file uploaded at a
 * lifecycle step and a file uploaded on the Documents tab are the same row. A missing document warns on its step; only the MSDS of
 * hazardous cargo blocks a step, and the mandatory ones block closing (enforced by the database: ff_missing_mandatory, tick_ff_step).
 *
 * Import (13): Invoice + packing list, VGM, CLP, SB copy, SI Draft from customer, MBL draft*, HBL draft*, MBL*, HBL*, Cargo Arrival Notice, DO*,
 *   Freight certificate*, Offloading letter.  (* mandatory; changed 12 Dec by Siddharth: Offloading letter is no longer mandatory, Freight certificate is)
 * Export: Booking confirmation*, SB copy*, SI from shipper, VGM, MBL draft, HBL draft, LEO*, MBL, HBL (MBL or HBL is mandatory), Pre-alert.
 *
 * SI rule (Siddharth, 16 Dec: "in a booking documents tab, if we upload a SI draft, only HBL things will be mandatory"): once an SI is in
 * (SI Draft from customer on an import, SI from shipper on an export), the BL documents that are mandatory are the HBL draft and the HBL;
 * the MBL draft and the MBL stop being mandatory and stop warning on their lifecycle steps. The other mandatory documents (DO, Freight
 * certificate, Booking confirmation, SB copy, LEO) are not BL documents and stay as they are. Same rule in the database: SQL 1242
 * (ff_missing_mandatory).
 */
export interface CheckItem {
  slot: SlotKey
  label: string
  /** The lifecycle step (code) this document belongs to, and its name for display. */
  step?: string
  stepName?: string
  /** Mandatory before closing. For an "either" pair (MBL or HBL) both carry `either`. */
  mandatory?: boolean
  either?: SlotKey
  blocks?: boolean
  /** Not mandatory and no step warning because an SI is in (the MBL draft and the MBL). */
  relaxedBySi?: boolean
}

/** What a booking has: its files (superseded ones are left out) or the set of slots that have a current file. */
export type HaveFiles = { slot: string; status?: string | null }[] | Set<string>
const slotsIn = (files: HaveFiles): Set<string> => (files instanceof Set ? files : new Set(files.filter((x) => x.status !== 'Superseded').map((x) => x.slot)))
/** An SI is in: the SI slot has a current file. */
export const siIsIn = (files?: HaveFiles | null): boolean => !!files && slotsIn(files).has('SI')

/** The SI rule: the HBL draft and the HBL are the mandatory BL documents, the MBL draft and the MBL are not (no "either" pair left). */
function hblOnly(c: CheckItem): CheckItem {
  if (c.slot === 'MBL_DRAFT' || c.slot === 'MBL') return { ...c, mandatory: false, either: undefined, relaxedBySi: true }
  if (c.slot === 'HBL_DRAFT' || c.slot === 'HBL') return { ...c, mandatory: true, either: undefined }
  return c
}

type Row = [slot: SlotKey, label: string, step?: string, stepName?: string, mandatory?: boolean, either?: SlotKey]
const build = (rows: Row[]): CheckItem[] => rows.map(([slot, label, step, stepName, mandatory, either]) => ({ slot, label, step, stepName, mandatory, either }))

const IMPORT: CheckItem[] = build([
  ['CI_PL', 'Invoice + packing list'],
  ['VGM', 'VGM'],
  ['CLP', 'CLP'],
  ['SHIPPING_BILL', 'SB copy (shipping bill)'],
  ['SI', 'SI Draft from customer', 'imp_si_check', 'SI checked against HBL draft'],
  ['MBL_DRAFT', 'MBL draft', 'imp_bl_draft', 'MBL and HBL draft received', true],
  ['HBL_DRAFT', 'HBL draft', 'imp_bl_draft', 'MBL and HBL draft received', true],
  ['MBL', 'MBL', 'imp_bl_confirm', 'MBL and HBL confirmation received from customer', true],
  ['HBL', 'HBL', 'imp_bl_confirm', 'MBL and HBL confirmation received from customer', true],
  ['CAN', 'Cargo Arrival Notice', 'imp_arrival_notice', 'Arrival notice sent'],
  ['DO', 'DO (delivery order)', 'imp_do_received', 'DO received', true],
  ['FREIGHT_CERT', 'Freight certificate', 'imp_freight_cert', 'Freight certificate sent', true],
  ['OFFLOADING_LETTER', 'Offloading letter'],
])

const EXPORT: CheckItem[] = build([
  ['BOOKING_COPY', 'Booking confirmation', 'exp_line_confirmed', 'Booking confirmed by line', true],
  ['SHIPPING_BILL', 'SB copy (shipping bill)', 'exp_sb', 'Shipping bill received', true],
  ['SI', 'SI from shipper', 'exp_si', 'SI received from shipper'],
  ['VGM', 'VGM', 'exp_vgm', 'VGM submitted'],
  ['MBL_DRAFT', 'MBL draft', 'exp_bl_draft', 'MBL and HBL draft'],
  ['HBL_DRAFT', 'HBL draft', 'exp_bl_draft', 'MBL and HBL draft'],
  ['LEO', 'LEO (let export order)', 'exp_leo', 'LEO received', true],
  ['MBL', 'MBL', 'exp_bl_released', 'BL released', true, 'HBL'],
  ['HBL', 'HBL', 'exp_bl_released', 'BL released', true, 'MBL'],
  ['PRE_ALERT', 'Pre-alert', 'exp_pre_alert', 'Pre-alert sent to destination agent'],
])

/** The checklist of a booking. Pass its files (or the slots it has) so the SI rule applies; without them the plain list comes back. */
export function checklistFor(f: Pick<FfShipment, 'bookingType' | 'mode' | 'hazmatStatus'>, files?: HaveFiles | null): CheckItem[] {
  let items: CheckItem[]
  if (f.bookingType === 'Import') items = f.mode === 'Air' ? [{ slot: 'AWB', label: 'Air waybill' }, ...IMPORT.filter((c) => !['VGM', 'CLP', 'MBL_DRAFT', 'HBL_DRAFT'].includes(c.slot))] : IMPORT
  else if (f.bookingType === 'Export') items = f.mode === 'Air' ? [{ slot: 'AWB', label: 'Air waybill' }, ...EXPORT.filter((c) => !['VGM', 'MBL_DRAFT', 'HBL_DRAFT', 'MBL', 'HBL', 'PRE_ALERT'].includes(c.slot))] : EXPORT
  else items = []
  const msds: CheckItem = { slot: 'MSDS', label: 'MSDS (hazardous cargo)', step: f.bookingType === 'Import' ? 'imp_request' : 'exp_line_confirmed', stepName: 'Booking request received', blocks: true }
  // G2: optional extra documents, never mandatory
  const extra: CheckItem[] = items.length ? ([['BOOKING_REQUEST_MAIL', 'Booking request mail'],
    // F107: the line's own booking confirmation has its row on RKS imports too, never mandatory (an export has it on its list above)
    ...(f.bookingType === 'Import' && isRksCompany() ? [['BOOKING_COPY', 'Booking confirmation']] : []), ['INSURANCE_CERT', 'Insurance certificate'], ['COO', 'Certificate of origin'], ['PHYTO_CERT', 'Phytosanitary / fumigation certificate'], ['LC', 'Letter of credit (LC)'],
    ...(f.bookingType === 'Export' ? [['CRO_FILE', 'CRO file']] : [])] as [SlotKey, string][]).filter(([k]) => !items.some((i) => i.slot === k)).map(([slot, label]) => ({ slot, label })) : []
  items = [...items, ...extra]
  // 74: the checklist follows Import / Export: a slot marked for one direction never shows on the other (CRO file export only, DO import only)
  const side = (slot: SlotKey) => SLOTS.find((x) => x.key === slot)
  items = items.filter((c) => !(f.bookingType === 'Import' && side(c.slot)?.exportOnly) && !(f.bookingType === 'Export' && side(c.slot)?.importOnly))
  if (siIsIn(files)) items = items.map(hblOnly)
  return f.hazmatStatus === 'Haz' ? [msds, ...items] : items
}

/**
 * F168: whether a mandatory document should be in by now, for the "Documents pending" count and list (never for closing, which needs them all).
 *   Import: the BL drafts and the BLs once the ship has sailed; the DO and the freight certificate once it has arrived.
 *   Export: the booking confirmation once the line's booking number is in; the shipping bill, LEO and BL once the ship has sailed.
 */
export function docDue(slot: SlotKey, b: { type: string | null; sailed: boolean; arrived: boolean; lineNo: boolean }): boolean {
  if (b.type === 'Import' && (slot === 'DO' || slot === 'FREIGHT_CERT')) return b.arrived
  if (b.type === 'Export' && slot === 'BOOKING_COPY') return b.lineNo || b.sailed
  return b.sailed || b.arrived
}

export type ItemState = 'Missing' | 'Uploaded' | 'Approved'

/** Missing, Uploaded (or Issued) or Approved, from the current (not superseded) files of the slot. */
export function stateOf(slot: SlotKey, files: DocFile[]): ItemState {
  const live = files.filter((x) => x.slot === slot && x.status !== 'Superseded')
  if (live.length === 0) return 'Missing'
  return live.some((x) => x.approved_at) ? 'Approved' : 'Uploaded'
}

/** The tab header: "Mandatory 2/4 · All 9/13". An "MBL or HBL" pair counts once. */
export function docCounts(items: CheckItem[], files: DocFile[]): { mandDone: number; mandTotal: number; done: number; total: number } {
  const have = (c: CheckItem) => stateOf(c.slot, files) !== 'Missing'
  const mand = items.filter((c) => c.mandatory && !(c.either && c.slot > c.either))
  const mandDone = mand.filter((c) => have(c) || (c.either ? stateOf(c.either, files) !== 'Missing' : false)).length
  return { mandDone, mandTotal: mand.length, done: items.filter(have).length, total: items.length }
}

/** The documents a step (by its code) still needs, for the warning on that step. */
export function missingForStep(stepCode: string | undefined, f: Pick<FfShipment, 'bookingType' | 'mode' | 'hazmatStatus'>, files: DocFile[]): CheckItem[] {
  if (!stepCode) return []
  return checklistFor(f, files).filter((c) => c.step === stepCode && !c.relaxedBySi && stateOf(c.slot, files) === 'Missing' && !(c.either && stateOf(c.either, files) !== 'Missing'))
}
