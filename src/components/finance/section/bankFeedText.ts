/** Words for the RKS bank feed page (BankFeed.tsx), kept apart so tests/zoho/bank-feed.test.mjs can check them. */

export interface FeedStatusLike {
  set_up: boolean; enabled: boolean; connected: boolean; busy_minutes: number; daily_call_cap: number; calls_today: number
  last_ok_at: string | null; running: boolean; last_error: string | null; last_error_at: string | null
}

export const STATUS_LABEL: Record<string, string> = {
  uncategorized: 'Unmatched', categorized: 'Categorised', manually_added: 'Added by hand', matched: 'Matched', excluded: 'Excluded',
}

/** "just now", "4 min ago", "2 h ago", or the date for anything older than a day. */
export function sinceText(iso: string | null, now: number): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  return new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10)
}

/** The one line beside Sync now: whether the feed is running, when it last brought Zoho in, and any problem in plain words. */
export function feedLine(s: FeedStatusLike, now: number): { text: string; tone: 'ok' | 'quiet' | 'bad' } {
  if (!s.set_up) return { text: 'The bank feed is not set up for this company.', tone: 'quiet' }
  if (!s.connected) return { text: 'Zoho is not connected (Settings > Zoho).', tone: 'bad' }
  const last = s.last_ok_at ? `Last synced ${sinceText(s.last_ok_at, now)}.` : 'Not synced yet.'
  if (s.last_error && s.last_error_at && (!s.last_ok_at || Date.parse(s.last_error_at) > Date.parse(s.last_ok_at))) {
    return { text: `${last} The last try failed: ${s.last_error}`, tone: 'bad' }
  }
  if (s.calls_today >= s.daily_call_cap) return { text: `${last} Paused until midnight: today's ${s.daily_call_cap} Zoho calls for the feed are used.`, tone: 'bad' }
  if (!s.enabled) return { text: `${last} Automatic sync is off; Sync now still works.`, tone: 'quiet' }
  if (s.running) return { text: `${last} Reading Zoho now…`, tone: 'ok' }
  return { text: `${last} Live: Zoho is read every ${s.busy_minutes === 1 ? 'minute' : `${s.busy_minutes} minutes`} while this page is open.`, tone: 'ok' }
}

// ── Layout helpers for the redesigned Bank page (19 Dec, Ameya: "make the bank live screen a little bold and creative"). Pure, so the test can check them.

export interface LineLike { date: string; amount: number; direction: 'in' | 'out' }

const DAY_MS = 86_400_000
export const addDays = (ymd: string, d: number) => new Date(Date.parse(ymd + 'T00:00:00Z') + d * DAY_MS).toISOString().slice(0, 10)
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS)
const signed = (x: LineLike) => (x.direction === 'in' ? x.amount : -x.amount)

/** An account whose newest bank line is this many days old or more is called out as quiet (the bank feed in Zoho may have stopped). */
export const STALE_DAYS = 7

/** How old an account's newest line is: null when it has no line in the window read. */
export function staleness(newest: string | null, today: string): { days: number | null; stale: boolean } {
  if (!newest) return { days: null, stale: true }
  const days = Math.max(0, daysBetween(newest, today))
  return { days, stale: days >= STALE_DAYS }
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** "16 Dec", with the year when it is not this year's. */
export function shortDate(ymd: string, today: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return `${d} ${MON[m - 1]}${String(y) === today.slice(0, 4) ? '' : ` ${y}`}`
}
/** The heading of a day's group: Today, Yesterday, or "Wed 16 Dec". */
export function dayLabel(ymd: string, today: string): string {
  if (ymd === today) return 'Today'
  if (ymd === addDays(today, -1)) return 'Yesterday'
  return `${WDAY[new Date(ymd + 'T00:00:00Z').getUTCDay()]} ${shortDate(ymd, today)}`
}

/** Lines by day, newest day first, each with its money in and out. Lines keep their order inside a day. */
export function groupByDay<T extends LineLike>(rows: T[]): { date: string; rows: T[]; inn: number; out: number }[] {
  const m = new Map<string, { date: string; rows: T[]; inn: number; out: number }>()
  for (const r of rows) {
    const g = m.get(r.date) ?? { date: r.date, rows: [], inn: 0, out: 0 }
    g.rows.push(r)
    if (r.direction === 'in') g.inn += r.amount; else g.out += r.amount
    m.set(r.date, g)
  }
  return [...m.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}

/** Money in and out on each day from `from` to `to` (days with nothing are 0), for the bar chart. Out is negative so it hangs below the line. */
export function dailyFlow(rows: LineLike[], from: string, to: string): { date: string; inn: number; out: number }[] {
  const n = daysBetween(from, to)
  if (n < 0) return []
  const by = new Map<string, { inn: number; out: number }>()
  for (const r of rows) {
    if (r.date < from || r.date > to) continue
    const g = by.get(r.date) ?? { inn: 0, out: 0 }
    if (r.direction === 'in') g.inn += r.amount; else g.out -= r.amount
    by.set(r.date, g)
  }
  return Array.from({ length: n + 1 }, (_, i) => { const date = addDays(from, i); const g = by.get(date); return { date, inn: g?.inn ?? 0, out: g?.out ?? 0 } })
}

/**
 * The bank-statement balance at the end of each of the last `days` days, worked back from today's statement balance by taking off
 * each later line. Only as good as the lines read (90 days), so the page calls it a trend, not a statement.
 */
export function balanceTrail(current: number, rows: LineLike[], today: string, days = 30): number[] {
  const after = new Map<string, number>()
  for (const r of rows) after.set(r.date, (after.get(r.date) ?? 0) + signed(r))
  const out: number[] = []
  let bal = current
  for (let i = 0; i < days; i++) {
    const d = addDays(today, -i)
    out.push(bal)
    bal -= after.get(d) ?? 0
  }
  // lines dated after today (should not happen) are ignored by starting from today
  return out.reverse()
}

/** ₹1.13 Cr, ₹6.3 L, ₹45.2K: for chart axes and small captions only (the cards show the full amount). */
export function compactAmount(n: number, currency = 'INR'): string {
  const sym = currency === 'INR' ? '₹' : currency === 'USD' ? '$' : `${currency} `
  const a = Math.abs(n), s = n < 0 ? '−' : ''
  const f = (v: number) => (v >= 100 ? Math.round(v).toString() : v >= 10 ? v.toFixed(1).replace(/\.0$/, '') : v.toFixed(2).replace(/\.?0+$/, ''))
  if (currency === 'INR') {
    if (a >= 1e7) return `${s}${sym}${f(a / 1e7)} Cr`
    if (a >= 1e5) return `${s}${sym}${f(a / 1e5)} L`
  } else {
    if (a >= 1e6) return `${s}${sym}${f(a / 1e6)}M`
  }
  if (a >= 1e3) return `${s}${sym}${f(a / 1e3)}K`
  return `${s}${sym}${Math.round(a)}`
}

/** Two accounts can carry the same name in Zoho (RKS has two "RKS GLOBAL LOGISTICS PRIVATE LIMITED"): tell them apart by the end of Zoho's id. */
export function accountTag(id: string, name: string, all: { account_id: string; name: string }[]): string {
  return all.some((x) => x.account_id !== id && x.name.trim().toLowerCase() === name.trim().toLowerCase()) ? `Zoho id ··${id.slice(-4)}` : ''
}
