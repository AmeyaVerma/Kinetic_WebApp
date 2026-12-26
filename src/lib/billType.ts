import { isFreightLine } from './freightDue.ts'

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
