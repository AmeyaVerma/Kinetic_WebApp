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

// ── 2280 (20 Dec, Ameya): line bills split into ocean freight and locals. "The line's payment usd charges are all ocean freight, the
// inr are locals here, use that info, scan the purchase invoices yourself." Zoho keeps these bills in INR (freight converted from
// USD), so the currency of each line is found from, in this order: the whole bill in USD; the line's own text ("1Cont. X 130 X
// 93.55", "USD 650 @ 88.5"); the attached line invoice (PDF), on that charge's row; a plainly freight charge name (a guess, flagged).
// Nothing found: INR, so locals. An Admin can change any line on Finance > Line freight.

export type LineHow = 'note' | 'pdf' | 'bill' | 'name' | 'none'
export type PdfState = 'read' | 'no_text' | 'not_pdf' | 'none' | 'error'
export interface BillLine { line_no: number; name: string; description: string; amount: number; currency: 'USD' | 'INR' | null; usd: number | null; how: LineHow }
export interface BillSplit { zoho_id: string; modified: string; fx: number | null; pdf: PdfState; lines: BillLine[] }

const amt = (s: string) => Number(s.replace(/,/g, ''))
/** A USD rate in INR is between 40 and 200; anything else read as one is not. */
const okFx = (n: number | null | undefined) => (n != null && Number.isFinite(n) && n >= 40 && n <= 200 ? n : null)
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** USD in a line's own text: "1Cont. X 130 X 93.55" (count x USD x rate), "2 x USD 650 @ 88.5", "USD 1,200.00". */
export function noteUsd(text: string): { usd: number; fx: number | null } | null {
  const t = str(text)
  let m = t.match(/(\d+(?:\.\d+)?)\s*(?:cont\w*|ctr\w*|cntr\w*|containers?|units?|nos|teus?|x?\s*[24]0\s*'?\s*(?:ft|gp|hc|dv)?)?\.?\s*[xX×*]\s*(?:USD|US\$|\$)?\s*([\d,]+(?:\.\d+)?)\s*(?:USD)?\s*[xX×*@]\s*(?:INR|Rs\.?|₹)?\s*([\d,]+(?:\.\d+)?)/i)
  if (m) {
    const fx = okFx(amt(m[3]))
    if (fx) return { usd: Math.round(amt(m[1]) * amt(m[2]) * 100) / 100, fx }
  }
  m = t.match(/(?:\bUSD|US\$)\s*([\d,]+(?:\.\d+)?)(?:\s*(?:[@xX×*]|ROE|EX\.?\s*RATE)\s*:?\s*([\d,]+(?:\.\d+)?))?/i)
  if (m) return { usd: amt(m[1]), fx: m[2] ? okFx(amt(m[2])) : null }
  return null
}

/** The USD rate printed on a line invoice: "Exchange rate 88.50", "Ex. Rate: 88.5", "ROE 88.50", "Rate of exchange INR 88.50". */
export function pdfFx(text: string): number | null {
  const re = /(?:exchange\s*rate|ex(?:ch)?\.?\s*rate|rate\s*of\s*exchange|\bROE\b|conversion\s*rate|USD\s*rate)\s*[:\-=]?\s*(?:INR|Rs\.?|₹)?\s*([\d,]{2,6}(?:\.\d+)?)/gi
  for (const m of str(text).matchAll(re)) { const fx = okFx(amt(m[1])); if (fx) return fx }
  return null
}

/** Words of a charge as it is found in a PDF's text: case, spacing and punctuation do not matter. */
const flat = (s: string) => str(s).toUpperCase().replace(/[^A-Z0-9$₹]+/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * The currency printed on a charge's row in the line invoice's text, or null when the row is not found or shows none.
 * Line invoices wrap long charge names over several lines ("CONGESTION / SURCHARGE 996521 1 NOS 150.00 USD 96.53"), so the text is
 * read as one run of words: the row is the words after the charge's name, up to the next charge of the same bill or 30 words.
 * usd: the row's USD figure, when two figures on it multiply (with a quantity, if any) to the line's INR amount and one of them is a
 * USD rate (40 to 200); fx is that rate. Otherwise both are null and the bill's or booking's rate is used.
 */
export function pdfRow(pdfText: string, name: string, otherNames: string[], amount?: number): { currency: 'USD' | 'INR'; usd: number | null; fx: number | null } | null {
  const words = (x: string) => flat(x).split(' ').filter(Boolean)
  const key = words(name)
  if (!key.length || key.join(' ').length < 3) return null
  const raw = str(pdfText).split(/\s+/).filter(Boolean)
  const ft = raw.map((t) => flat(t))
  // where a run of words starts and ends (tokens that flatten to nothing, like "-" or "a)", are stepped over)
  const findAll = (ws: string[]): { from: number; to: number }[] => {
    const hits: { from: number; to: number }[] = []
    for (let i = 0; i < ft.length; i++) {
      let j = i, k = 0
      while (j < ft.length && k < ws.length) {
        if (!ft[j]) { j++; continue }
        const parts = ft[j].split(' ')
        if (parts.every((p, n) => ws[k + n] === p)) { k += parts.length; j++ } else break
      }
      if (k >= ws.length && ft[i]) hits.push({ from: i, to: j })
    }
    return hits
  }
  const otherStarts = otherNames.map(words).filter((o) => o.length && o.join(' ') !== key.join(' ') && !key.join(' ').includes(o.join(' ')))
    .flatMap((o) => findAll(o).map((h) => h.from))
  for (const hit of findAll(key)) {
    let end = Math.min(raw.length, hit.to + 30)
    for (const o of otherStarts) if (o >= hit.to && o < end) end = o
    const win = ft.slice(hit.to, end)
    const usdAt = win.findIndex((w) => w === 'USD' || w === 'US$' || w === 'US $' || w === '$')
    const inrAt = win.findIndex((w) => w === 'INR' || w === '₹' || w === 'RS')
    if (usdAt < 0 && inrAt < 0) continue
    if (usdAt < 0 || (inrAt >= 0 && inrAt < usdAt)) return { currency: 'INR', usd: null, fx: null }
    // the USD figure: two numbers on the row whose product (times a quantity on the row, if any) is the INR amount
    // numbers on the row, with their place (before or after the USD mark)
    const nums = raw.slice(hit.to, end).map((t, i) => ({ v: amt(t.replace(/[^0-9.,-]/g, '')), ok: /^-?[\d,]+(\.\d+)?$/.test(t.replace(/[^0-9.,-]/g, '')), after: i > usdAt }))
      .filter((n) => n.ok && Number.isFinite(n.v) && n.v !== 0)
    let usd: number | null = null, fx: number | null = null
    if (amount) {
      const qs = [1, ...nums.map((n) => n.v).filter((n) => Number.isInteger(n) && n > 0 && n <= 50)]
      const fits = (u: number, r: number) => qs.find((q) => Math.abs(q * u * r - amount) <= Math.max(1, Math.abs(amount) * 0.01))
      // most line invoices print "<USD amount> USD <rate>" or "USD <amount> <rate>": try the rate after the mark first
      const orders: [(n: typeof nums[0]) => boolean, (n: typeof nums[0]) => boolean][] = [[(n) => !n.after, (n) => n.after], [(n) => n.after, (n) => n.after], [() => true, () => true]]
      outer: for (const [isU, isR] of orders) {
        for (const r of nums.filter(isR)) {
          if (!okFx(r.v)) continue
          for (const u of nums.filter(isU)) {
            if (u === r) continue
            const q = fits(u.v, r.v)
            if (q !== undefined) { usd = Math.round(q * u.v * 100) / 100; fx = r.v; break outer }
          }
        }
      }
    }
    return { currency: 'USD', usd, fx }
  }
  return null
}
/** The currency alone (see pdfRow). */
export const pdfCurrency = (pdfText: string, name: string, otherNames: string[]) => pdfRow(pdfText, name, otherNames)?.currency ?? null

/** A charge that is plainly ocean freight by its name, when nothing else says (a guess, shown as one). */
export const looksFreight = (name: string) => /\b(OCEAN|SEA|BASIC|MAIN\s*LINE)\s*FREIGHT\b|\bO\s*\/?\s*F\b|\bBAS\b/.test(flat(name).replace(/ /g, ' '))

/** One Zoho bill (its detail) and its PDF text, split line by line. */
export function splitBill(zohoId: string, bill: Z, pdfText: string, pdf: PdfState): BillSplit {
  const items = ((bill.line_items ?? []) as Z[])
  const billCur = str(bill.currency_code || 'INR').toUpperCase()
  const names = items.map((l) => str(l.name))
  let fx = okFx(numOrNull(bill.exchange_rate)) ?? pdfFx(pdfText)
  const lines: BillLine[] = items.map((l, i) => {
    const name = str(l.name).trim(), description = str(l.description).trim()
    const amount = num(l.item_total ?? (num(l.rate) * num(l.quantity || 1)))
    if (billCur === 'USD') return { line_no: i + 1, name, description, amount, currency: 'USD', usd: amount, how: 'bill' }
    const note = noteUsd(`${name} ${description}`)
    if (note) { if (!fx && note.fx) fx = note.fx; return { line_no: i + 1, name, description, amount, currency: 'USD', usd: note.usd, how: 'note' } }
    const row = pdf === 'read' ? pdfRow(pdfText, name, names, amount) : null
    if (row) {
      if (row.fx && !fx) fx = row.fx
      return { line_no: i + 1, name, description, amount, currency: row.currency, usd: row.usd, how: 'pdf' }
    }
    if (looksFreight(name)) return { line_no: i + 1, name, description, amount, currency: 'USD', usd: null, how: 'name' }
    return { line_no: i + 1, name, description, amount, currency: null, usd: null, how: 'none' }
  })
  // a freight line with no USD figure of its own: its INR at the bill's rate (when the bill or its PDF gives one; else the database
  // uses the booking's rate)
  for (const l of lines) if (l.currency === 'USD' && l.usd === null && fx && billCur === 'INR') l.usd = Math.round((l.amount / fx) * 100) / 100
  return { zoho_id: zohoId, modified: str(bill.last_modified_time), fx: billCur === 'INR' ? fx : null, pdf, lines }
}

/** Whether a bill has a PDF to read, from its detail: Zoho lists its files in `documents` (file_type) or says has_attachment. */
export function billPdf(bill: Z): 'pdf' | 'other' | 'none' {
  const docs = ((bill.documents ?? []) as Z[])
  if (docs.length) return docs.some((d) => /pdf/i.test(str(d.file_type) || str(d.file_name))) ? 'pdf' : 'other'
  return bill.has_attachment ? 'pdf' : 'none'
}
