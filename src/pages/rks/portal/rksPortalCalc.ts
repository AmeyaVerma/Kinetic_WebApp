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

/**
 * One line per box for the customer: where its free time stands and, once over, the detention running so far.
 * `kl`: a Kinetic box. Free days only, never an amount, and an export's free days run from the depot pick-up.
 */
export function boxLine(box: RksBox, kl?: { export: boolean }): { text: string; tone: 'ok' | 'warn' | 'bad' | 'muted' } {
  const x = kl ? { ...box, amount: null } : box
  if (kl && !x.returnedOn) {
    if (x.freeDays == null) return { text: `${x.dischargedOn ? `${kl.export ? 'Picked up' : 'Discharged'} ${day(x.dischargedOn)} · f` : 'F'}ree days not set yet`, tone: 'muted' }
    if (!x.dischargedOn) return { text: `${x.freeDays} free days, counted from ${kl.export ? 'pick-up' : 'discharge'}`, tone: 'muted' }
  }
  if (x.returnedOn) return { text: `Returned ${day(x.returnedOn)}${x.overDays > 0 ? ` · ${x.overDays} days over free time` : ''}${x.amount ? ` · detention ${money(x.amount, x.currency ?? 'INR')}` : ''}`, tone: 'muted' }
  if (!x.dischargedOn) return { text: x.freeDays ? `${x.freeDays} free days, counted from discharge` : 'Free time starts at discharge', tone: 'muted' }
  if (x.freeDays == null) return { text: `Discharged ${day(x.dischargedOn)} · free days not set yet`, tone: 'muted' }
  if (x.overDays > 0) {
    const amt = x.amount != null ? ` · detention running ${money(x.amount, x.currency ?? 'INR')}` : ''
    return { text: `${x.overDays} ${x.overDays === 1 ? 'day' : 'days'} over free time${amt}`, tone: 'bad' }
  }
  const left = x.daysLeft ?? 0
  return { text: `Free until ${day(x.freeEndsOn)} · ${left} ${left === 1 ? 'day' : 'days'} left`, tone: left <= 3 ? 'warn' : 'ok' }
}


/** The keys kl_portal_send_si keeps (SQL 3822). Everything is text. */
export const SI_KEYS = ['shipper', 'consignee', 'notify_party', 'cargo_description', 'hs_code', 'packages', 'package_type', 'gross_weight_kg', 'net_weight_kg', 'measurement_m3', 'marks', 'note'] as const
export type SiKey = (typeof SI_KEYS)[number]
export type SiForm = Record<SiKey, string>
/** What the customer sent before, else what the booking already says. */
export function siStart(sent: Record<string, unknown> | null | undefined, b: { shipper: string | null; consignee: string | null; notifyParty: string | null; commodity: string | null; packages: string | null; packageType: string | null; grossWeightKg: string | null }): SiForm {
  const known: Partial<SiForm> = { shipper: b.shipper ?? '', consignee: b.consignee ?? '', notify_party: b.notifyParty ?? '', cargo_description: b.commodity ?? '', packages: b.packages ?? '', package_type: b.packageType ?? '', gross_weight_kg: b.grossWeightKg ?? '' }
  return Object.fromEntries(SI_KEYS.map((k) => [k, sent ? String(sent[k] ?? '') : known[k] ?? ''])) as SiForm
}
export function siProblem(f: SiForm): string | null {
  if (!f.shipper.trim() || !f.consignee.trim() || !f.cargo_description.trim() || !f.packages.trim() || !f.gross_weight_kg.trim()) return 'Fill in the fields marked *.'
  const n = (v: string) => (/^\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : NaN)
  if (!Number.isInteger(n(f.packages)) || !(n(f.packages) > 0)) return 'Packages must be a whole number.'
  if (!(n(f.gross_weight_kg) > 0)) return 'Gross weight must be a number in kg.'
  if (f.net_weight_kg.trim() && !(n(f.net_weight_kg) > 0)) return 'Net weight must be a number in kg.'
  if (n(f.net_weight_kg) > n(f.gross_weight_kg)) return 'Net weight cannot be more than gross weight.'
  if (f.measurement_m3.trim() && !(n(f.measurement_m3) > 0)) return 'Measurement must be a number in m³.'
  return null
}

/** When an invoice counts as paid, for the list. Kinetic: one with nothing left to pay and no payment behind it (from before the ERP, or credited in full) is paid too, without a date. */
export function paidState(i: { paidAt: string | null; settledOn: string | null; balance: number | null; docKind: string; invoiceDate: string }, kinetic: boolean): { paidAt: string | null; noPaidDate: boolean } {
  const on = i.paidAt ?? i.settledOn
  if (on || !kinetic || i.balance == null || i.balance > 0.005 || i.docKind === 'Credit Note') return { paidAt: on, noPaidDate: false }
  return { paidAt: i.invoiceDate, noPaidDate: true }
}

export interface BookingAsk { want: string; direction: string; pol: string; pod: string; container: string; count: string; cargo: string; hazardous: boolean; ready: string; note: string }
export const SHIP_TODAY = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
/** The booking or rate form, written out as the request staff read. */
export function bookingAskText(f: BookingAsk): { topic: string; body: string } {
  const t = (v: string) => v.trim()
  return {
    topic: `${f.want} request: ${t(f.pol)} to ${t(f.pod)}`.slice(0, 120),
    body: [`${f.want} request, ${f.direction.toLowerCase()}`, `Port of loading: ${t(f.pol)}`, `Port of discharge: ${t(f.pod)}`, `Container: ${f.count} x ${f.container}`,
      `Cargo: ${t(f.cargo)}`, `Hazardous cargo: ${f.hazardous ? 'Yes' : 'No'}`, `Ready on: ${day(f.ready)}`, ...(t(f.note) ? [`Note: ${t(f.note)}`] : [])].join('\n'),
  }
}
