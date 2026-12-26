/**
 * Pure helpers of the RKS customer portal (no Supabase, no React), so tests/portal can run them in node.
 */
/** A day as the pack shows it: "17 Dec 2026". Dates from the database are plain days, so no time zone shift. */
export function day(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function money(n: number, currency = 'INR'): string {
  try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n) }
  catch { return `${currency} ${n.toFixed(2)}` }
}

/** For the big figures in the banner: no paise. */
export function whole(n: number, currency = 'INR'): string {
  try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(n) }
  catch { return `${currency} ${Math.round(n)}` }
}

export interface StatementLine { date: string; kind: string; ref: string; booking: string | null; currency: string; amount: number; debit: number; credit: number; balance: number }
/** Running balance in INR: debit adds (you owe), credit takes off. Rounded to paise at every step. */
export function withBalance(opening: number, rows: Omit<StatementLine, 'balance'>[]): { lines: StatementLine[]; totalDebit: number; totalCredit: number; closing: number } {
  let bal = opening, dr = 0, cr = 0
  const lines = rows.map((r) => {
    bal = Math.round((bal + r.debit - r.credit) * 100) / 100
    dr += r.debit; cr += r.credit
    return { ...r, balance: bal }
  })
  return { lines, totalDebit: Math.round(dr * 100) / 100, totalCredit: Math.round(cr * 100) / 100, closing: bal }
}

export interface RksBox {
  ref: string; containerNo: string; sizeType: string | null; dischargedOn: string | null; returnedOn: string | null; freeDays: number | null
  freeEndsOn: string | null; daysUsed: number | null; daysLeft: number | null; overDays: number; amount: number | null; currency: string | null; risk: string
}

/** One line per box for the customer: where its free time stands and, once over, the detention running so far. */
export function boxLine(x: RksBox): { text: string; tone: 'ok' | 'warn' | 'bad' | 'muted' } {
  if (x.returnedOn) return { text: `Returned ${day(x.returnedOn)}${x.overDays > 0 ? ` · ${x.overDays} days over free time` : ''}${x.amount ? ` · detention ${money(x.amount, x.currency ?? 'INR')}` : ''}`, tone: 'muted' }
  if (!x.dischargedOn) return { text: x.freeDays ? `${x.freeDays} free days, counted from discharge` : 'Free time starts at discharge', tone: 'muted' }
  if (x.freeDays == null) return { text: `Discharged ${day(x.dischargedOn)} · free days not set yet`, tone: 'muted' }
  if (x.overDays > 0) {
    const amt = x.amount != null ? ` · detention running ${money(x.amount, x.currency ?? 'INR')}` : ''
    return { text: `${x.overDays} days over free time${amt}`, tone: 'bad' }
  }
  const left = x.daysLeft ?? 0
  return { text: `Free until ${day(x.freeEndsOn)} · ${left} ${left === 1 ? 'day' : 'days'} left`, tone: left <= 3 ? 'warn' : 'ok' }
}


export interface BookingAsk { want: string; direction: string; pol: string; pod: string; container: string; count: string; cargo: string; ready: string; note: string }
export const SHIP_TODAY = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
/** The booking or rate form, written out as the request staff read. */
export function bookingAskText(f: BookingAsk): { topic: string; body: string } {
  const t = (v: string) => v.trim()
  return {
    topic: `${f.want} request: ${t(f.pol)} to ${t(f.pod)}`.slice(0, 120),
    body: [`${f.want} request, ${f.direction.toLowerCase()}`, `Port of loading: ${t(f.pol)}`, `Port of discharge: ${t(f.pod)}`, `Container: ${f.count} x ${f.container}`,
      `Cargo: ${t(f.cargo)}`, `Ready on: ${day(f.ready)}`, ...(t(f.note) ? [`Note: ${t(f.note)}`] : [])].join('\n'),
  }
}
