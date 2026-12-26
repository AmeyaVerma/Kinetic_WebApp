/**
 * Receipts and ageing maths (E1.5). Pure counting, no database: the screens and the unit test both use these.
 * An invoice is settled by cash received PLUS tax deducted at source (TDS). The balance is what is still owed.
 * Ageing counts days past the due date (the invoice date when there is no due date): 0-30, 31-60, 61-90, 90+; an invoice
 * not yet past its due date sits in "Not due". Money is added in whole paise so totals never drift.
 */
export const BUCKETS = ['Not due', '0-30', '31-60', '61-90', '90+'] as const
export type Bucket = (typeof BUCKETS)[number]

export const toPaise = (v: unknown): number => Math.round(Number(v ?? 0) * 100)
export const fromPaise = (p: number): number => p / 100

export function bucketOf(daysPastDue: number): Bucket {
  if (daysPastDue <= 0) return 'Not due'
  if (daysPastDue <= 30) return '0-30'
  if (daysPastDue <= 60) return '31-60'
  if (daysPastDue <= 90) return '61-90'
  return '90+'
}

export interface ReceiptLike { amount: number | string; tds_amount: number | string; /** SQL 3302: up to a rupee given up to settle it */ round_off?: number | string | null; voided_at?: string | null }

/** cash + TDS (and a round-off of up to a rupee) of the receipts that have not been voided */
export function settledOf(receipts: ReceiptLike[]): number {
  return fromPaise(receipts.filter((r) => !r.voided_at).reduce((a, r) => a + toPaise(r.amount) + toPaise(r.tds_amount) + toPaise(r.round_off), 0))
}
/** What is left. `credits` = the issued credit notes against it (RKS, creditsAgainst): they never push it below zero. The same rule as _invoice_balance (SQL 3351). */
export function balanceOf(total: number | string, receipts: ReceiptLike[], credits = 0): number {
  const owed = toPaise(total) - Math.round(settledOf(receipts) * 100)
  return fromPaise(owed > 0 ? Math.max(0, owed - toPaise(credits)) : owed)
}

/** the most a new receipt (cash plus TDS) may be */
/** SQL 3665: "Other" that says cash is cash; it is refused until Cash is chosen. */
export const saysCash = (mode: string, ...words: (string | null | undefined)[]): boolean => mode === 'Other' && words.some((w) => /\bcash\b/i.test(w ?? ''))

export const maxNextReceipt = (balance: number): number => Math.max(0, balance)

export interface AgeRow {
  invoice_id: string; invoice_ref: string; party_id: string | null; party_name: string | null; currency: string
  balance: number | string; days_past_due: number; bucket?: string
}
export interface AgeLine { party: string; partyId: string | null; currency: string; buckets: Record<Bucket, number>; total: number; invoices: number }

/** one line per customer and currency (amounts in different currencies are never added together) */
export function ageingByCustomer(rows: AgeRow[]): AgeLine[] {
  const map = new Map<string, { line: AgeLine; paise: Record<Bucket, number>; tot: number }>()
  for (const r of rows) {
    const key = `${r.party_id ?? r.party_name ?? ''}|${r.currency}`
    let e = map.get(key)
    if (!e) {
      e = { line: { party: r.party_name ?? '(no party)', partyId: r.party_id, currency: r.currency, buckets: { 'Not due': 0, '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }, total: 0, invoices: 0 }, paise: { 'Not due': 0, '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }, tot: 0 }
      map.set(key, e)
    }
    const b = bucketOf(r.days_past_due)
    e.paise[b] += toPaise(r.balance)
    e.tot += toPaise(r.balance)
    e.line.invoices += 1
  }
  return [...map.values()].map(({ line, paise, tot }) => {
    for (const b of BUCKETS) line.buckets[b] = fromPaise(paise[b])
    line.total = fromPaise(tot)
    return line
  }).sort((a, b) => (b.total - a.total) || a.party.localeCompare(b.party))
}

/** totals of each bucket for one currency */
export function ageingTotals(lines: AgeLine[], currency: string): Record<Bucket, number> & { total: number } {
  const t: Record<Bucket, number> = { 'Not due': 0, '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }
  let all = 0
  for (const l of lines.filter((x) => x.currency === currency)) { for (const b of BUCKETS) t[b] += toPaise(l.buckets[b]); all += toPaise(l.total) }
  return { ...(Object.fromEntries(BUCKETS.map((b) => [b, fromPaise(t[b])])) as Record<Bucket, number>), total: fromPaise(all) }
}

/** the overdue list: past the due date and still owing, oldest first */
export const overdueList = (rows: AgeRow[]): AgeRow[] => rows.filter((r) => r.days_past_due > 0 && toPaise(r.balance) > 0).sort((a, b) => b.days_past_due - a.days_past_due)
