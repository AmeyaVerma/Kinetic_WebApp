// Pure helpers of the Zoho sales and purchases sync (no Deno, no network), so node tests can run them: tests/zoho/books-sync.test.mjs.

export type Kind = 'invoice' | 'bill'
export type RunKind = 'quick' | 'full' | 'detail'

export interface ListDoc {
  kind: Kind; zoho_id: string; number: string; reference: string; party_name: string; zoho_contact_id: string; date: string | null
  due_date: string | null; status: string; currency: string; exchange_rate: number; total: number; balance: number; last_modified: string
}
export interface DetailDoc {
  kind: Kind; zoho_id: string; sub_total: number | null; tax_total: number | null; total: number | null; exchange_rate: number | null
  last_modified: string; match_text: string
}

type Z = Record<string, unknown>
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const numOrNull = (v: unknown) => (v == null || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null)
const str = (v: unknown) => (v == null ? '' : String(v))
const day = (v: unknown) => { const s = str(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null }

/** Zoho's list path, the array key in its answer and its id field, per kind. */
export const PATHS: Record<Kind, { list: string; key: string; one: string; id: string; number: string; party: string; contact: string }> = {
  invoice: { list: '/invoices', key: 'invoices', one: 'invoice', id: 'invoice_id', number: 'invoice_number', party: 'customer_name', contact: 'customer_id' },
  bill: { list: '/bills', key: 'bills', one: 'bill', id: 'bill_id', number: 'bill_number', party: 'vendor_name', contact: 'vendor_id' },
}

/** One row of GET /invoices or GET /bills, as it is saved. On a bill, reference_number is the "Order Number" box in Zoho: RKS types
    the booking no. or HBL no. there (Ameya, 19 Dec), so a bill is matched from the list row alone, before its detail is read. */
export function mapListRow(kind: Kind, x: Z): ListDoc {
  const p = PATHS[kind]
  return {
    kind, zoho_id: str(x[p.id]), number: str(x[p.number]), reference: str(x.reference_number), party_name: str(x[p.party]),
    zoho_contact_id: str(x[p.contact]), date: day(x.date), due_date: day(x.due_date), status: str(x.status).toLowerCase(),
    currency: str(x.currency_code || 'INR').toUpperCase(), exchange_rate: num(x.exchange_rate) || 1, total: num(x.total), balance: num(x.balance),
    last_modified: str(x.last_modified_time),
  }
}

/** The words of a document a booking can be found in: its reference, sales or purchase order number, notes, custom fields and
    line names and descriptions. Terms are left out (the same boilerplate on every invoice). */
export function detailText(x: Z): string {
  const parts: string[] = [str(x.reference_number), str(x.salesorder_number), str(x.purchaseorder_number ?? x.purchaseorder_numbers), str(x.notes)]
  for (const c of (x.custom_fields ?? []) as Z[]) parts.push(str(c.value_formatted ?? c.value))
  for (const l of (x.line_items ?? []) as Z[]) parts.push(str(l.name), str(l.description))
  return parts.map((s) => s.trim()).filter(Boolean).join(' | ').slice(0, 6000)
}

/** GET /invoices/{id} or /bills/{id}, as it is saved. */
export function mapDetail(kind: Kind, zohoId: string, x: Z): DetailDoc {
  return {
    kind, zoho_id: zohoId, sub_total: numOrNull(x.sub_total), tax_total: numOrNull(x.tax_total), total: numOrNull(x.total),
    exchange_rate: numOrNull(x.exchange_rate), last_modified: str(x.last_modified_time), match_text: detailText(x),
  }
}

/** Pages of 200 a run reads per kind: quick reads the newest page; full reads every page back to from_date (25 at most). */
export const pagesFor = (run: RunKind): number => (run === 'quick' ? 1 : run === 'full' ? 25 : 0)

/** Zoho sorts by date, newest first. Paging stops when Zoho has no more pages or the page reached dates before from_date.
    complete: every document dated from from_date on was listed (so a saved one that is missing was deleted in Zoho). */
export function afterPage(rows: ListDoc[], hasMore: boolean, fromDate: string, page: number, maxPages: number): { stop: boolean; complete: boolean } {
  const oldest = rows.length ? rows[rows.length - 1].date : null
  const pastFloor = !!oldest && oldest < fromDate
  if (!hasMore || pastFloor) return { stop: true, complete: true }
  if (page >= maxPages) return { stop: true, complete: false }
  return { stop: false, complete: false }
}

/** Zoho answers an expired or replaced access token with HTTP 401 (code 57 or 14). Then the token is asked for again, once. */
export function isTokenProblem(status: number, body: Z): boolean {
  return status === 401 || body.code === 57 || body.code === 14
}
