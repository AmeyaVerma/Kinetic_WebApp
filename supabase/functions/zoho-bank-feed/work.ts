// Pure helpers of the Zoho bank feed (no Deno, no network), so node tests can run them: tests/zoho/bank-feed.test.mjs.

export type RunKind = 'quick' | 'full' | 'deep'

export interface FeedAccount {
  account_id: string; name: string; account_type: string; currency: string; balance: number; bank_balance: number | null
  uncategorized: number | null; is_active: boolean; fingerprint: string | null
}
export interface FeedTxn {
  txn_id: string; date: string; amount: number; direction: 'in' | 'out'; status: string; description: string; payee: string; reference: string; currency: string
}
/** One account's read: the transactions Zoho returned, newest first, and from which date on the read was complete.
    window_from null with all=true: the account's whole history was read (Zoho had no more pages). */
export interface AccountRead { account_id: string; all: boolean; window_from: string | null; txns: FeedTxn[] }

type Z = Record<string, unknown>
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const str = (v: unknown) => (v == null ? '' : String(v))

/** What changes in GET /bankaccounts when anything happens on the account: a feed line comes in (bank balance, unmatched count),
    a line is matched or categorised (Zoho balance, unmatched count). When this is the same as last time, the account is not read. */
export function fingerprint(a: Z): string {
  return [str(a.balance), str(a.bank_balance), str(a.uncategorized_transactions), str(a.account_name), a.is_active === false ? '0' : '1'].join('|')
}

/** Bank and credit card accounts only (Zoho also lists cash and petty cash here). */
export function isFeedAccount(a: Z): boolean {
  return ['bank', 'credit_card'].includes(str(a.account_type || 'bank').toLowerCase())
}

export function mapAccount(a: Z): Omit<FeedAccount, 'fingerprint'> {
  return {
    account_id: str(a.account_id), name: str(a.account_name), account_type: str(a.account_type || 'bank').toLowerCase(), currency: str(a.currency_code || 'INR'),
    balance: num(a.balance), bank_balance: a.bank_balance == null || a.bank_balance === '' ? null : num(a.bank_balance),
    uncategorized: a.uncategorized_transactions == null ? null : num(a.uncategorized_transactions), is_active: a.is_active !== false,
  }
}

export function mapTxn(x: Z, a: Z): FeedTxn {
  return {
    txn_id: str(x.transaction_id), date: str(x.date).slice(0, 10), amount: Math.abs(num(x.amount)),
    // Zoho books a bank (or card) account as an asset: a debit puts money in, a credit takes it out (19 Dec, Ameya: in and out were swapped).
    direction: str(x.debit_or_credit || 'debit').toLowerCase() === 'credit' ? 'out' : 'in', status: str(x.status).toLowerCase(),
    description: str(x.description), payee: str(x.payee), reference: str(x.reference_number), currency: str(x.currency_code || a.currency_code || 'INR'),
  }
}

/** Which accounts this run reads, and how many pages of 200 each.
    deep: every account, up to 5 pages (about 90 days for a busy account); full: every account, page 1; quick: page 1 of the
    accounts whose fingerprint changed since the last saved one, plus any account never read before. */
export function pickAccounts(kind: RunKind, accounts: Z[], saved: Map<string, string | null>): { account_id: string; pages: number }[] {
  const out: { account_id: string; pages: number }[] = []
  for (const a of accounts) {
    if (a.is_active === false || !isFeedAccount(a)) continue
    const id = str(a.account_id)
    const old = saved.get(id)
    const pages = kind === 'deep' || old == null ? 5 : 1
    if (kind === 'quick' && old != null && old === fingerprint(a)) continue
    out.push({ account_id: id, pages })
  }
  return out
}

/** The date from which a read is complete. Zoho sorts by date, newest first; a date can be split across two pages, so when more
    pages are left the oldest date read is not complete and the window starts the day after it. */
export function windowOf(oldestDate: string, hasMore: boolean, rowsRead: number): { all: boolean; window_from: string | null } {
  if (!hasMore) return { all: true, window_from: null }
  if (!rowsRead || !/^\d{4}-\d{2}-\d{2}$/.test(oldestDate)) return { all: false, window_from: null }
  const next = new Date(Date.parse(oldestDate + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10)
  return { all: false, window_from: next }
}

/** Deep reads stop once the page reaches dates older than this many days. */
export const DEEP_DAYS = 90
export const oldestWanted = (today: string) => new Date(Date.parse(today + 'T00:00:00Z') - DEEP_DAYS * 86_400_000).toISOString().slice(0, 10)

/** Zoho answers an expired or replaced access token with HTTP 401 (code 57 or 14). Then the token is asked for again, once. */
export function isTokenProblem(status: number, body: Z): boolean {
  return status === 401 || body.code === 57 || body.code === 14
}
