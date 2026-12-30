import { isFreightLine } from './freightDue.ts'
import type { EditorLine } from './invoiceCalc.ts'

/** What a sales invoice is for (SQL 2960, 3240). Detention and Repair recovery are Kinetic NVOCC's (SQL 3673): they are neither the booking's freight nor its local invoice. */
export type BillType = 'freight' | 'local' | 'additional_local' | 'detention' | 'repair'
export const BILL_NAME: Record<BillType, string> = { freight: 'Freight invoice', local: 'Local invoice', additional_local: 'Additional local invoice', detention: 'Detention invoice', repair: 'Repair recovery invoice' }
/** The local charges are filled into and checked on these only. */
export const isLocalBill = (t: BillType) => t === 'local' || t === 'additional_local'

/** Terminal handling is what a main local invoice always has. */
const hasThc = (names: (string | null)[]): boolean => names.some((n) => /terminal handling|\b[do]?thc\b/i.test(n ?? ''))
/** The type a new invoice starts with, from its lines. The D&D and repair desks write "Detention <box>" and "M&R MR-<no>" lines.
 * `hasLocal`: the booking has a local invoice already, so another local one is an additional one, which the DO does not wait for (SQL 4016). */
export function startType(names: string[], nvTypes: boolean, hasLocal = false): BillType {
  const lines = names.map((n) => n.trim()).filter(Boolean)
  if (nvTypes && lines.length) {
    if (lines.every((n) => /^(detention|demurrage)\b/i.test(n))) return 'detention'
    if (lines.every((n) => /^(M&R\b|(container )?(repair|damage))/i.test(n))) return 'repair'
  }
  return lines.some(isFreightLine) ? 'freight' : hasLocal && !hasThc(lines) ? 'additional_local' : 'local'
}

type StartLine = Pick<EditorLine, 'key' | 'name' | 'qty' | 'rate' | 'currency'> & Partial<Pick<EditorLine, 'narration' | 'discount' | 'discountPct'>>
/** The lines a new invoice started with (ocean freight at the sell rate) and nobody changed: a Local invoice does not bill them. */
export function startLeft(now: StartLine[], start: StartLine[]): string[] {
  return start.filter((s) => isFreightLine(s.name)).filter((s) => now.some((l) => l.key === s.key && l.name === s.name && l.qty === s.qty && l.rate === s.rate && l.currency === s.currency
    && (l.narration ?? '').trim() === (s.narration ?? '').trim() && (l.discount || 0) === (s.discount || 0) && (l.discountPct || 0) === (s.discountPct || 0))).map((s) => s.key)
}
/** Freight is chosen again: the freight lines that Local took out stand first, before what was added meanwhile. Not when freight was typed in by hand since. */
export const freightBack = <T extends { name: string }>(now: T[], tookOut: T[]): T[] => (now.some((l) => isFreightLine(l.name)) ? now : [...tookOut, ...now])

/** Kinetic NVOCC: which sell lines a new invoice starts with, and its type. Without a type named: the freight first, when it is not billed yet, else the local ones. */
export function sellToBill<T extends { name: string }>(sell: T[], made: { freight: boolean; local: boolean }, freight: (name: string) => boolean, bill?: BillType): { bill?: BillType; lines: T[] } {
  const f = sell.filter((l) => freight(l.name)), rest = sell.filter((l) => !freight(l.name))
  if (bill === 'freight' || (!bill && !made.freight && f.length)) return { bill: 'freight', lines: made.freight ? [] : f }
  return { bill, lines: made.local ? [] : rest }
}

type Billed = { id?: string; created_at?: string | null; type?: string | null; bill_type?: string | null; doc_kind?: string | null; status?: string | null; made_in_erp?: boolean | null; document_request_id?: string | null; deleted_at?: string | null; invoice_lines?: { particulars: string | null }[] | null }
/** Does the booking have its main local invoice already: typed Local, with terminal handling, or made before `me`? The same rule as the database's (SQL 4016). */
export const billsLocal = (rows: Billed[], me?: { id: string; created_at?: string | null } | null): boolean =>
  rows.some((r) => r.id !== me?.id && !r.deleted_at && !r.document_request_id && !['Cancelled', 'Void'].includes(String(r.status ?? '')) && (r.doc_kind === 'Tax Invoice' ? r.status !== 'Draft' : r.doc_kind === 'Proforma' && r.made_in_erp !== false)
    && (r.bill_type === 'local' || hasThc((r.invoice_lines ?? []).map((l) => l.particulars)) || !me?.created_at || !r.created_at || Date.parse(r.created_at) < Date.parse(me.created_at))
    && (r.bill_type ? r.bill_type === 'local' : !!r.invoice_lines?.length && !r.invoice_lines.some((l) => /freight/i.test(l.particulars ?? '') && !/certificate/i.test(l.particulars ?? '')) && !r.invoice_lines.every((l) => /detention|demurrage|damage|repair/i.test(l.particulars ?? ''))))

/** Is the ocean freight of a booking on a sales invoice already? Then a new one starts as a local invoice. */
export const billsFreight = (rows: { bill_type?: string | null; doc_kind?: string | null; status?: string | null; deleted_at?: string | null; invoice_lines?: { particulars: string | null }[] | null }[]): boolean =>
  rows.some((r) => !r.deleted_at && !['Cancelled', 'Void'].includes(String(r.status ?? '')) && ['Proforma', 'Tax Invoice'].includes(String(r.doc_kind))
    && (r.bill_type === 'freight' || (r.invoice_lines ?? []).some((l) => /\b(ocean|sea|air) ?freight\b/i.test(l.particulars ?? ''))))
