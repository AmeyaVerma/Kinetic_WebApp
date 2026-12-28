/** The customer statement on the SOA page: months and the documents behind them. Free of the database, so tests/soa/customerSoa.test.mjs can run it. */
export interface SoaDoc { id: string; erp_ref: string | null; invoice_no: string | null; invoice_date: string; currency: string; grand_total: number | null; status: string; doc_kind: string; against_invoice_id: string | null }
export interface SoaReceipt { invoice_id: string; received_on: string; amount: number; tds_amount: number; round_off: number | null }

const r2 = (n: number) => Math.round((n + (n < 0 ? -1 : 1) * Number.EPSILON) * 100) / 100
export const isCredit = (i: { doc_kind: string }) => i.doc_kind === 'Credit Note'
/** What a document adds to what the customer owes: a credit note takes away. */
export const owes = (i: SoaDoc) => (isCredit(i) ? -Math.abs(Number(i.grand_total ?? 0)) : Number(i.grand_total ?? 0))
const paid = (r: SoaReceipt) => Number(r.amount) + Number(r.tds_amount) + Number(r.round_off ?? 0)

/** Newest month first. Closing = opening + invoiced - credit notes - received. */
export function soaMonths(docs: SoaDoc[], rec: SoaReceipt[], cur: string) {
  const mine = docs.filter((i) => i.currency === cur), ids = new Set(mine.map((i) => i.id)), got_ = rec.filter((r) => ids.has(r.invoice_id))
  const yms = [...new Set([...mine.map((i) => i.invoice_date.slice(0, 7)), ...got_.map((r) => r.received_on.slice(0, 7))])].sort()
  let run = 0
  return yms.map((ym) => {
    const now = mine.filter((i) => i.invoice_date.startsWith(ym))
    const raised = r2(now.filter((i) => !isCredit(i)).reduce((a, i) => a + owes(i), 0)), credited = r2(now.filter(isCredit).reduce((a, i) => a - owes(i), 0))
    const got = r2(got_.filter((r) => r.received_on.startsWith(ym)).reduce((a, r) => a + paid(r), 0)), opening = run
    run = r2(run + raised - credited - got)
    return { ym, opening, raised, credited, got, closing: run }
  }).reverse()
}

/** The documents of a month: everything raised in it and everything before it that is still open. The balances add up to the closing balance of the month. */
export function soaDetail(docs: SoaDoc[], rec: SoaReceipt[], cur: string, ym: string) {
  const rows = docs.filter((i) => i.currency === cur && i.invoice_date.slice(0, 7) <= ym).map((i) => {
    const got = r2(rec.filter((r) => r.invoice_id === i.id && r.received_on.slice(0, 7) <= ym).reduce((a, r) => a + paid(r), 0))
    return { i, amount: owes(i), got, bal: r2(owes(i) - got) }
  })
  // an invoice and its notes stand together: once they come to nothing, all of them are done
  const own = new Set(rows.map((r) => r.i.id)), key = (i: SoaDoc) => (i.against_invoice_id && own.has(i.against_invoice_id) ? i.against_invoice_id : i.id), net = new Map<string, number>()
  for (const r of rows) net.set(key(r.i), r2((net.get(key(r.i)) ?? 0) + r.bal))
  return rows.map((r) => ({ ...r, net: net.get(key(r.i)) ?? 0 })).filter((r) => r.i.invoice_date.startsWith(ym) || (Math.abs(r.bal) > 0.005 && Math.abs(r.net) > 0.005))
}
export const soaWord = (r: { i: SoaDoc; bal: number; net: number }) => (isCredit(r.i) ? 'Credit note' : r.bal <= 0.005 ? 'Paid' : r.net <= 0.005 ? 'Credited' : 'Open')

/** The customer list beside the statement. An unpaid invoice counts less the credit notes on it; a credit note on a paid invoice only lists its customer (the statement shows what is left). */
export interface SoaOpen { id: string; party_id: string | null; party_name: string | null; currency: string; grand_total: number | null; doc_kind: string; against_invoice_id: string | null }
export function soaOpen(docs: SoaOpen[]): (SoaOpen & { left: number })[] {
  const credited = new Map<string, number>()
  for (const d of docs) if (isCredit(d) && d.against_invoice_id) credited.set(d.against_invoice_id, (credited.get(d.against_invoice_id) ?? 0) + Number(d.grand_total ?? 0))
  return docs.map((d) => ({ ...d, left: isCredit(d) ? 0 : Math.max(0, r2(Number(d.grand_total ?? 0) - (credited.get(d.id) ?? 0))) }))
}
