import { money } from './invoiceCalc.ts'

/** SQL 1940: what rks_invoice_delete_preview() returns, and the line that says what happens to the payments. */
export type DeleteReceipt = { id: string; received_on: string; amount: number; tds: number; currency: string; mode: string; reference: string | null; from_advance: boolean }
export type DeletePreview = { number: string; doc_kind: string | null; party: string | null; has_party: boolean; currency: string; total: number; blocked: string | null; receipts: DeleteReceipt[]
  /** SQL 3667, a Tax Invoice: the Admin ticks that it was not sent; and a refusal that a Credit Note answers */ ask_not_sent?: boolean; credit_note?: boolean }

export const cur = (c: string) => (c === 'INR' ? '₹' : `${c} `)

/** What happens to the payments, in words, for the choice made (void them, or keep them as customer credit). */
export function paymentsLine(receipts: DeleteReceipt[], choice: 'void' | 'credit', currency: string): string {
  if (receipts.length === 0) return 'No payment is recorded on it.'
  const own = receipts.filter((r) => !r.from_advance && Number(r.amount) > 0)
  const adv = receipts.filter((r) => r.from_advance)
  const tds = receipts.reduce((s, r) => s + Number(r.tds || 0), 0)
  const sum = (rs: DeleteReceipt[]) => cur(currency) + money(rs.reduce((s, r) => s + Number(r.amount || 0), 0))
  const parts: string[] = []
  if (own.length) parts.push(choice === 'credit'
    ? `${sum(own)} is kept as customer credit (an advance Accounts can use on another invoice of this customer).`
    : `${sum(own)} received is voided with your reason.`)
  if (adv.length) parts.push(`${sum(adv)} came from an advance and goes back to that advance.`)
  if (tds > 0.005) parts.push(`TDS of ${cur(currency)}${money(tds)} is voided with the payment${choice === 'credit' ? ' and is not carried into the credit' : ''}.`)
  return parts.join(' ')
}
