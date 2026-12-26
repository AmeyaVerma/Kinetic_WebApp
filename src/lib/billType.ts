import { isFreightLine } from './freightDue.ts'
import type { EditorLine } from './invoiceCalc.ts'

/** What a sales invoice is for (SQL 2960, 3240). Detention and Repair recovery are Kinetic NVOCC's (SQL 3673): they are neither the booking's freight nor its local invoice. */
export type BillType = 'freight' | 'local' | 'additional_local' | 'detention' | 'repair'
export const BILL_NAME: Record<BillType, string> = { freight: 'Freight invoice', local: 'Local invoice', additional_local: 'Additional local invoice', detention: 'Detention invoice', repair: 'Repair recovery invoice' }
/** The local charges are filled into and checked on these only. */
export const isLocalBill = (t: BillType) => t === 'local' || t === 'additional_local'

/** The type a new invoice starts with, from its lines. The D&D and repair desks write "Detention <box>" and "M&R MR-<no>" lines. */
export function startType(names: string[], nvTypes: boolean): BillType {
  const lines = names.map((n) => n.trim()).filter(Boolean)
  if (nvTypes && lines.length) {
    if (lines.every((n) => /^(detention|demurrage)\b/i.test(n))) return 'detention'
    if (lines.every((n) => /^(M&R\b|(container )?(repair|damage))/i.test(n))) return 'repair'
  }
  return lines.some(isFreightLine) ? 'freight' : 'local'
}

/** The lines a new invoice started with (ocean freight at the sell rate) and nobody changed: a Local invoice does not bill them. */
export function startLeft(now: Pick<EditorLine, 'key' | 'name' | 'qty' | 'rate' | 'currency'>[], start: EditorLine[]): string[] {
  return start.filter((s) => isFreightLine(s.name)).filter((s) => now.some((l) => l.key === s.key && l.name === s.name && l.qty === s.qty && l.rate === s.rate && l.currency === s.currency)).map((s) => s.key)
}

/** Is the ocean freight of a booking on a sales invoice already? Then a new one starts as a local invoice. */
export const billsFreight = (rows: { bill_type?: string | null; doc_kind?: string | null; status?: string | null; deleted_at?: string | null; invoice_lines?: { particulars: string | null }[] | null }[]): boolean =>
  rows.some((r) => !r.deleted_at && !['Cancelled', 'Void'].includes(String(r.status ?? '')) && ['Proforma', 'Tax Invoice'].includes(String(r.doc_kind))
    && (r.bill_type === 'freight' || (r.invoice_lines ?? []).some((l) => /\b(ocean|sea|air) ?freight\b/i.test(l.particulars ?? ''))))
