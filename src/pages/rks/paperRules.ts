import type { SlotKey } from '../../lib/ffDocs'
import { isSiPaper } from '../../components/portalShell/names'

/** Papers from a Kinetic customer, plain rules (SQL 3822). No Supabase, so tests can load them. */
export interface PaperAsk {
  id: string; thread_id: string; doc_type: string; ref: string | null
  /** the SI as typed */ form?: Record<string, unknown> | null; kind?: 'nvocc' | 'ff' | null; record_id?: string | null; /** the booking's values of the same fields now */ current?: Record<string, unknown> | null
  owner_name?: string | null; created_at?: string; answered_at?: string | null
}
export const SI_FIELDS: [string, string][] = [
  ['shipper', 'Shipper'], ['consignee', 'Consignee'], ['notify_party', 'Notify party'], ['cargo_description', 'Cargo'], ['hs_code', 'HS code'], ['packages', 'Packages'], ['package_type', 'Package type'],
  ['gross_weight_kg', 'Gross weight, kg'], ['net_weight_kg', 'Net weight, kg'], ['measurement_m3', 'Measurement, m³'], ['marks', 'Marks and numbers'], ['note', 'Note'],
]
const text = (v: unknown) => (v == null ? '' : String(v).trim())
const norm = (v: string) => { const n = v.replace(/,/g, ''); return n !== '' && !Number.isNaN(Number(n)) ? String(Number(n)) : v.replace(/\s+/g, ' ').toLowerCase() }
/** One line per field the customer filled: what is on the booking, what they typed, and whether it can go on the booking at all. */
export function formRows(form: Record<string, unknown>, current: Record<string, unknown> | null | undefined) {
  return SI_FIELDS.filter(([k]) => text(form[k])).map(([key, label]) => {
    const old = text(current?.[key]), now = text(form[key])
    return { key, label, old, now, can: !!current && key in current, same: norm(old) === norm(now) }
  })
}
/** Which slot of a freight booking a paper goes to; null when it has none. */
export function slotOf(docType: string): SlotKey | null {
  const t = docType.toLowerCase()
  if (isSiPaper(t)) return 'SI'
  if (/^vgm/.test(t)) return 'VGM'
  if (/shipping bill/.test(t)) return 'SHIPPING_BILL'
  if (/commercial invoice|packing list/.test(t)) return 'CI_PL'
  if (/msds/.test(t)) return 'MSDS'
  return null
}
/** The tick this person still needs before an SI may go on the booking (kl_paper_accept asks for the same); null = may accept. */
export function siTick(a: PaperAsk, can: (key: string) => boolean): string | null {
  if (!a.form) return null
  if (!['kb', 'kf', 'rb'].some((x) => can(`${x}.documents.use`))) return 'Needs the Documents tick.'
  return a.kind === 'ff' && !can('rb.shipment.use') ? 'Needs the tick "Shipment details: do".' : null
}
/** KYC, TDS and payment papers are not shipment papers; a freight paper without a slot stays on the request too. */
export const staysOnRequest = (a: PaperAsk) => !a.record_id || /kyc|tds|payment/i.test(a.doc_type) || (a.kind === 'ff' && !slotOf(a.doc_type))
