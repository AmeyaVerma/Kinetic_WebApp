import { supabase } from '../../../lib/supabaseClient'
import { useAuthStore } from '../../../store/useAuthStore'
import { companyKindOf, type CompanyKind } from '../../../lib/company'
import { todayIst } from '../../../lib/kpi'
import { zohoFunctionError } from '../../../lib/zohoErrors'
import { featureOn } from '../../../lib/features'
import { customersOwe } from '../../../lib/customersOwe'
import { bookingRebate, loadAgentRateRows, loadPartyNames, rebateLabel } from '../../../lib/agentRates'

/**
 * Finance section (change 185 + Siddharth's P&L review): the ONE typed interface every Finance screen reads through.
 *
 * Two kinds of feed sit behind it:
 *
 *  1. The profit engine (migrations 0850-0852; screens fall back to "waiting" until they are applied). Profit, GP, net profit, rebate, exchange gain/loss,
 *     GP per TEU, booking profit, sales totals in one INR figure, agent profit, leakage, margin alerts and the cash forecast
 *     ALL come from it. The screens never work any of these out themselves. If an engine function is not on the server yet,
 *     the call answers { state: 'waiting', on: 'engine' } and the screen shows "Waiting for the profit engine".
 *     The row types here are the contract the screens are built on; rename fields only together with the screens.
 *
 *  2. Plain reads of what is already on file, with no profit or exchange arithmetic: open invoices (receivables and the
 *     overdue list), proformas, vendor bills (payables, purchases), bills not yet matched in Zoho, unbilled jobs, and one
 *     booking's invoices and bills. Amounts stay in each document's own currency, side by side (₹ and $ are never added).
 *
 * Data rules: every read names its columns (never select *), money on bookings is never read here (it is blocked for staff in
 * the database, and Admin reads would go through ff_booking_money), and every read is scoped to the open company. Other
 * companies, and "All companies", come only from the engine (it runs as the group's Admin), so a plain read for another
 * company answers { state: 'other-company' }.
 */

/* ── Query, money and feed shapes ────────────────────────────────────────────── */

/** Kinetic can be read whole, or freight and NVOCC apart (SQL 3643). */
export type FinancePart = 'freight' | 'nvocc'
export type CompanyPick = CompanyKind | 'all' | `kinetic:${FinancePart}`
/** The company of a pick, without its part. */
export const companyOf = (c: CompanyPick) => c.split(':')[0] as CompanyKind | 'all'
const partOf = (c: CompanyPick): FinancePart | undefined => c.split(':')[1] as FinancePart | undefined
/** NVOCC bookings are in Finance here (switch finance_nvocc). RKS and Fedrex have none. */
const nvocc = () => activeTenant().kind === 'kinetic' && featureOn('finance_nvocc')
/** A line of a month that belongs to no booking (empty moves) has a made-up id that starts with zeros; it opens nothing and counts as no booking. */
export const isBooking = (id: string | null | undefined): id is string => !!id && !id.startsWith('00000000-0000-0000-0000')
export const COMPANY_LABEL: Record<CompanyPick, string> = { rks: 'RKS', kinetic: 'Kinetic', fedrex: 'Fedrex', all: 'All companies', 'kinetic:freight': 'Kinetic freight', 'kinetic:nvocc': 'Kinetic NVOCC' }

export interface FinanceQuery {
  company: CompanyPick
  /** YYYY-MM-DD, both ends included. */
  from: string
  to: string
}

export type ShowIn = 'INR' | 'USD'

/**
 * An engine amount. The engine's rule: one INR total with the USD part beside it. `inr` is the whole amount in rupees (each
 * USD line at that day's rate), `usd` the same whole amount in dollars (for the USD switch), `usdPart` the part that was billed
 * or paid in dollars, and `noRate` the number of lines left out because that day has no rate.
 */
export interface Money {
  inr: number; usd: number; usdPart: number; noRate: number
  /** RKS profit (SQL 3361): bookings left out because something is missing, the sales the profit was made on, and for one booking what is missing. */
  open?: number; on?: number; missing?: string
}

/** A plain amount read from documents, kept per currency (never converted here). */
export type Split = Record<string, number>

export type Feed<T> =
  | { state: 'ready'; data: T; source: 'engine' | 'erp'; asOf: string }
  | { state: 'waiting'; on: 'engine' | 'zoho'; what: string }
  | { state: 'other-company'; company: CompanyPick }
  | { state: 'error'; message: string }

const ready = <T,>(data: T, source: 'engine' | 'erp' = 'erp'): Feed<T> => ({ state: 'ready', data, source, asOf: new Date().toISOString() })
const waiting = <T,>(what: string, on: 'engine' | 'zoho' = 'engine'): Feed<T> => ({ state: 'waiting', on, what })
const failed = <T,>(e: unknown): Feed<T> => ({ state: 'error', message: e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : 'The figures could not be read.' })

/* ── Engine row types (the contract with DEV 27) ─────────────────────────────── */

/** One of the six owner figures on the Finance home: this month against last month. */
export type OwnerFigureKey = 'gp' | 'net_profit' | 'bank_balance' | 'overdue_receivables' | 'payables_due_week' | 'gp_per_teu'
export interface FigurePair<A> { now: A; before: A | null }
export interface OwnerFigure { key: OwnerFigureKey; label: string; hint: string; feed: Feed<FigurePair<Money | Split | number>> }

/** One booking in its profit month: estimated (from the costing sheet) beside actual (issued invoices less bills matched in Zoho). */
export interface BookingProfitRow {
  bookingId: string
  ref: string
  company: CompanyKind
  /** The booking's one profit month, YYYY-MM. */
  profitMonth: string
  /** The invoice party (customer profit follows the invoice party, not the booking party). */
  customer: string
  service: string
  lane: string
  agent: string
  teu: number
  estimated: { revenue: Money; cost: Money; gp: Money }
  /** Null while nothing is issued for the booking yet. */
  actual: { revenue: Money; cost: Money; gp: Money } | null
  /** Billed only on proforma: shown apart, never in revenue. */
  proformaBilled: Money
  /** Bills on this booking not yet matched in Zoho (left out of cost). */
  unmatchedBills: number
  rebate: Money
  fxGainLoss: Money
}

export interface MonthProfitRow { month: string; revenue: Money; cost: Money; gp: Money; estimatedGp: Money; netProfit: Money | null; teu: number; bookingIds: string[] }

export type SalesBy = 'customer' | 'service' | 'lane'
export interface SalesRow { key: string; bookings: number; teu: number; revenue: Money; gp: Money; proformaBilled: Money; bookingIds: string[] }

export interface AgentProfitRow { agentId: string | null; agent: string; bookings: number; teu: number; gp: Money; rebate: Money; bookingIds: string[] }

/** Rebate from agent (typed per container) × containers (SQL 1243). The engine sends each piece so the screen can show it, never work it out. */
export interface RebateLine { bookingId: string; ref: string; agent: string; line: string; paidToLine: Money; buy: Money; containers: number; rebate: Money; prepaid?: boolean
  /** SQL 1975: "Rebate from <party>" or "Rebate to <party>" (From with no party = the booking's agent) */
  rebateWho?: string }

export interface GpPerTeuRow { key: string; teu: number; gp: Money; gpPerTeu: Money; bookingIds: string[] }
export interface FxRow { bookingId: string; ref: string; customer: string; currency: string; amount: number; rateBooked: number | null; rateSettled: number | null; gainLoss: Money; noRate: boolean; docType?: string; docNo?: string }
export interface LeakageRow { bookingId: string; ref: string; customer: string; kind: string; detail: string; amount: Money }
export interface CashForecastRow { week: string; inflow: Money; outflow: Money; net: Money; bookingIds: string[] }
export interface MarginAlertRow { bookingId: string; ref: string; customer: string; estimatedMarginPct: number | null; actualMarginPct: number | null; gp: Money; estimatedGp?: Money; reason: string }
export interface AgentScoreRow { agent: string; bookings: number; teu: number; gp: Money; rebate: Money; soaOpen: Money; daysToSettle: number | null; bookingIds: string[] }
export interface CustomerProfitRow { customer: string; bookings: number; teu: number; revenue: Money; gp: Money; marginPct: number | null; overdue: Money; bookingIds: string[] }

/** Statements that come from Zoho Books (P&L, Balance Sheet, Cash Flow): sections of named lines. */
export interface StatementLine { label: string; amount: Money; indent?: number; total?: boolean }
export interface Statement { title: string; lines: StatementLine[] }

/* ── Plain-read row types (on file today) ────────────────────────────────────── */

export interface InvoiceLite {
  id: string
  number: string
  docKind: string
  party: string
  invoiceDate: string | null
  dueDate: string | null
  currency: string
  amount: number
  status: string
  zohoStatus: string
  paidAt: string | null
  bookingId: string | null
}

export interface BillLite {
  id: string
  billNo: string
  vendor: string
  billDate: string | null
  currency: string
  amount: number
  status: string
  bookingId: string | null
  bookingRef: string
  zohoBillNo: string
  zohoStatus: string
}

export interface BookingLite {
  id: string
  ref: string
  customer: string
  direction: string
  mode: string
  lane: string
  agent: string
  status: string
  etd: string
  created: string
}

export interface UnmatchedBill extends BillLite { reason: string }
export interface UnbilledJob extends BookingLite { daysSinceSailing: number | null; hasProforma: boolean; /** From the engine: the estimate waiting to be billed. */ estimatedGp?: Money }

/* ── The engine (migrations 0850-0852) ───────────────────────────────────────── */

/**
 * The profit engine is on: every screen below reads it through `engine`. If the engine's SQL is not applied yet (the function is
 * missing on the server), each screen falls back to "Waiting for the profit engine", as before.
 */
export const PROFIT_ENGINE_READY = true

type EngineFn<T> = (q: FinanceQuery) => Promise<T>

/** Thrown when the engine's function is not on the server yet; fromEngine turns it into the "waiting" state. */
class EngineMissing extends Error {}
const isMissing = (e: { code?: string; message?: string } | null | undefined): boolean =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function|function .* does not exist/i.test(e.message ?? ''))

type RpcArgs = Record<string, string | number | null>
/** One engine call; set-returning functions are read 1000 rows at a time. */
async function rpcRows(fn: string, args: RpcArgs): Promise<Rec[]> {
  const out: Rec[] = []
  for (let i = 0; i < 50; i++) {
    const { data, error } = await supabase.rpc(fn, args).range(i * 1000, i * 1000 + 999)
    if (error) { if (isMissing(error)) throw new EngineMissing(fn); throw new Error(error.message) }
    const rows = (data as Rec[] | null) ?? []
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}
async function rpcOne(fn: string, args: RpcArgs): Promise<unknown> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) { if (isMissing(error)) throw new EngineMissing(fn); throw new Error(error.message) }
  return data
}

const ZERO: Money = { inr: 0, usd: 0, usdPart: 0, noRate: 0 }
/** The engine's money object {inr, usd, usd_part, no_rate} → Money. */
export function toMoney(v: unknown): Money {
  if (!v || typeof v !== 'object') return ZERO
  const o = v as Rec
  return { inr: n(o.inr), usd: n(o.usd), usdPart: n(o.usd_part), noRate: n(o.no_rate), ...('on' in o ? { on: n(o.on), open: n(o.open), missing: s(o.missing) || undefined } : {}) }
}
const moneyOrNull = (v: unknown): Money | null => (v && typeof v === 'object' ? toMoney(v) : null)
const pctOrNull = (v: unknown): number | null => (v == null || v === '' ? null : n(v))
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(s) : [])
const kindOf = (v: unknown): CompanyKind => (s(v) === 'kinetic' || s(v) === 'fedrex' ? (s(v) as CompanyKind) : 'rks')
const period = (q: FinanceQuery): RpcArgs => ({ p_company: q.company, p_from: q.from, p_to: q.to })

function toBookingProfit(r: Rec): BookingProfitRow {
  return {
    bookingId: s(r.booking_id), ref: s(r.ref), company: kindOf(r.company), profitMonth: s(r.profit_month).slice(0, 7),
    customer: s(r.customer) || '—', service: s(r.service), lane: s(r.lane), agent: s(r.agent), teu: n(r.teu),
    estimated: { revenue: toMoney(r.est_revenue), cost: toMoney(r.est_cost), gp: toMoney(r.est_gp) },
    actual: r.has_actual ? { revenue: toMoney(r.revenue), cost: toMoney(r.cost), gp: toMoney(r.gp) } : null,
    proformaBilled: toMoney(r.proforma), unmatchedBills: n(r.unmatched_bills), rebate: toMoney(r.rebate), fxGainLoss: toMoney(r.fx_gain_loss),
  }
}

/** Each screen's engine call (functions in 0851 and 0852). Every profit, GP, rebate and exchange figure comes from here. */
export const engine: Partial<{
  bookingProfit: EngineFn<BookingProfitRow[]>
  profitByMonth: EngineFn<MonthProfitRow[]>
  sales: (q: FinanceQuery, by: SalesBy) => Promise<SalesRow[]>
  agentProfit: EngineFn<AgentProfitRow[]>
  rebates: EngineFn<RebateLine[]>
  gpPerTeu: (q: FinanceQuery, by: 'month' | 'customer' | 'lane') => Promise<GpPerTeuRow[]>
  fx: EngineFn<FxRow[]>
  leakage: EngineFn<LeakageRow[]>
  cashForecast: EngineFn<CashForecastRow[]>
  marginAlerts: EngineFn<MarginAlertRow[]>
  agentScorecard: EngineFn<AgentScoreRow[]>
  customerProfit: EngineFn<CustomerProfitRow[]>
  bookingProfitOne: (bookingId: string) => Promise<BookingProfitRow | null>
  owner: (q: FinanceQuery, today: string) => Promise<OwnerEngineFigures>
  unmatchedBills: (q: FinanceQuery | null) => Promise<UnmatchedBill[]>
  unbilledJobs: (q: FinanceQuery, today: string) => Promise<UnbilledJob[]>
}> = {
  bookingProfit: async (q) => (await rpcRows('fin_booking_profit', period(q))).map(toBookingProfit),
  bookingProfitOne: async (id) => {
    const rows = await rpcRows('fin_booking_profit', { p_company: null, p_from: null, p_to: null, p_booking: id })
    return rows[0] ? toBookingProfit(rows[0]) : null
  },
  profitByMonth: async (q) => (await rpcRows('fin_profit_by_month', period(q))).map((r) => ({
    month: s(r.month).slice(0, 7), revenue: toMoney(r.revenue), cost: toMoney(r.cost), gp: toMoney(r.gp), estimatedGp: toMoney(r.est_gp),
    netProfit: null, teu: n(r.teu), bookingIds: ids(r.booking_ids),
  })),
  sales: async (q, by) => (await rpcRows('fin_sales', { ...period(q), p_by: by })).map((r) => ({
    key: s(r.key) || '—', bookings: n(r.bookings), teu: n(r.teu), revenue: toMoney(r.revenue), gp: toMoney(r.gp), proformaBilled: toMoney(r.proforma), bookingIds: ids(r.booking_ids),
  })),
  agentProfit: async (q) => (await rpcRows('fin_agent_profit', period(q))).map((r) => ({
    agentId: s(r.agent_id) || null, agent: s(r.agent) || 'No agent', bookings: n(r.bookings), teu: n(r.teu), gp: toMoney(r.gp), rebate: toMoney(r.rebate), bookingIds: ids(r.booking_ids),
  })),
  rebates: async (q) => {
    const rows = (await rpcRows('fin_rebates', period(q))).map((r) => ({
      bookingId: s(r.booking_id), ref: s(r.ref), agent: s(r.agent), line: [s(r.line_name), s(r.container_type)].filter((x) => x && x !== '—').join(' · ') || '—',
      paidToLine: toMoney(r.paid_to_line), buy: toMoney(r.buy), containers: n(r.containers), rebate: toMoney(r.rebate), prepaid: !!r.prepaid,
    }) as RebateLine)
    // 1975: who each booking's rebate is from or to, read from its (Admin-only) rate rows
    const rates = await loadAgentRateRows([...new Set(rows.map((r) => r.bookingId).filter(Boolean))])
    const by = new Map<string, ReturnType<typeof bookingRebate>>()
    for (const id of new Set(rates.map((r) => r.ff_shipment_id))) by.set(id, bookingRebate(rates.filter((r) => r.ff_shipment_id === id)))
    const names = await loadPartyNames([...by.values()].map((b) => b.partyId))
    return rows.map((r) => { const b = by.get(r.bookingId); return { ...r, rebateWho: rebateLabel(b?.dir ?? 'from', b?.partyId ? names.get(b.partyId) : r.agent) } })
  },
  gpPerTeu: async (q, by) => (await rpcRows('fin_gp_per_teu', { ...period(q), p_by: by })).map((r) => ({
    key: s(r.key) || '—', teu: n(r.teu), gp: toMoney(r.gp), gpPerTeu: toMoney(r.gp_per_teu), bookingIds: ids(r.booking_ids),
  })),
  fx: async (q) => (await rpcRows('fin_fx_gain_loss', period(q))).map((r) => ({
    bookingId: s(r.booking_id), ref: s(r.ref) || s(r.doc_no), customer: s(r.party), currency: s(r.currency), amount: n(r.amount),
    rateBooked: r.rate_booked == null ? null : n(r.rate_booked), rateSettled: r.rate_settled == null ? null : n(r.rate_settled),
    gainLoss: toMoney(r.gain_loss), noRate: !!r.no_rate, docType: s(r.doc_type), docNo: s(r.doc_no),
  })),
  leakage: async (q) => (await rpcRows('fin_leakage', period(q))).map((r) => ({
    bookingId: s(r.booking_id), ref: s(r.ref), customer: s(r.customer), kind: s(r.kind), detail: s(r.detail), amount: toMoney(r.amount),
  })),
  cashForecast: async (q) => (await rpcRows('fin_cash_forecast', { p_company: q.company, p_today: todayIst(), p_weeks: 8 })).map((r) => ({
    week: s(r.week_start).slice(0, 10) || 'No due date', inflow: toMoney(r.inflow), outflow: toMoney(r.outflow), net: toMoney(r.net), bookingIds: ids(r.booking_ids),
  })),
  marginAlerts: async (q) => (await rpcRows('fin_margin_alerts', { ...period(q), p_min_pct: 10 })).map((r) => ({
    bookingId: s(r.booking_id), ref: s(r.ref), customer: s(r.customer), estimatedMarginPct: pctOrNull(r.est_margin_pct), actualMarginPct: pctOrNull(r.actual_margin_pct),
    gp: toMoney(r.gp), estimatedGp: toMoney(r.est_gp), reason: s(r.reason),
  })),
  agentScorecard: async (q) => (await rpcRows('fin_agent_scorecard', period(q))).map((r) => ({
    agent: s(r.agent) || 'No agent', bookings: n(r.bookings), teu: n(r.teu), gp: toMoney(r.gp), rebate: toMoney(r.rebate), soaOpen: toMoney(r.soa_open),
    daysToSettle: r.days_to_settle == null ? null : n(r.days_to_settle), bookingIds: ids(r.booking_ids),
  })),
  customerProfit: async (q) => (await rpcRows('fin_customer_profit', period(q))).map((r) => ({
    customer: s(r.customer) || '—', bookings: n(r.bookings), teu: n(r.teu), revenue: toMoney(r.revenue), gp: toMoney(r.gp), marginPct: pctOrNull(r.margin_pct),
    overdue: toMoney(r.overdue), bookingIds: ids(r.booking_ids),
  })),
  owner: async (q, today) => {
    const o = ((await rpcOne('fin_owner_figures', { p_company: q.company, p_today: today })) ?? {}) as Rec
    const pair = (k: string): FigurePair<Money> => { const x = (o[k] ?? {}) as Rec; return { now: toMoney(x.now), before: moneyOrNull(x.before) } }
    const pt = (o.gp_per_teu ?? {}) as Rec
    return {
      gp: pair('gp'), overdue: pair('overdue'), payablesDueWeek: pair('payables_due_week'),
      gpPerTeu: { now: moneyOrNull(pt.now), before: moneyOrNull(pt.before) },
    }
  },
  unmatchedBills: async (q) => (await rpcRows('fin_unmatched_bills', { p_company: q?.company ?? 'rks', p_from: null, p_to: q?.to ?? null })).map((r) => ({
    id: s(r.bill_id), billNo: s(r.bill_no), vendor: s(r.vendor) || 'Unknown', billDate: d(r.bill_date) || null, currency: s(r.currency) || 'INR', amount: n(r.amount),
    status: '', bookingId: s(r.booking_id) || null, bookingRef: s(r.booking_ref), zohoBillNo: s(r.zoho_bill_no), zohoStatus: s(r.zoho_status), reason: s(r.reason),
  })),
  unbilledJobs: async (q, today) => (await rpcRows('fin_unbilled_jobs', { ...period(q), p_today: today })).map((r) => ({
    id: s(r.booking_id), ref: s(r.ref), customer: s(r.customer), direction: s(r.direction), mode: s(r.mode), lane: s(r.lane), agent: s(r.agent),
    status: s(r.status) || 'Open', etd: d(r.sailed), created: d(r.made), daysSinceSailing: r.days_since_sailing == null ? null : n(r.days_since_sailing),
    hasProforma: !!r.has_proforma, estimatedGp: toMoney(r.est_gp),
  })),
}

/** What fin_owner_figures gives the owner dashboard (net profit and the bank balance come from Zoho). */
export interface OwnerEngineFigures { gp: FigurePair<Money>; overdue: FigurePair<Money>; payablesDueWeek: FigurePair<Money>; gpPerTeu: FigurePair<Money | null> }

async function fromEngine<T>(what: string, call: (() => Promise<T>) | undefined): Promise<Feed<T>> {
  if (!PROFIT_ENGINE_READY || !call) return waiting<T>(what)
  try { return ready(await call(), 'engine') } catch (e) { return e instanceof EngineMissing ? waiting<T>(what) : failed<T>(e) }
}

/* ── Zoho-only figures ───────────────────────────────────────────────────────── */

/** P&L, Balance Sheet, Cash Flow, bank balance, taxes and TDS come from Zoho Books, which this app does not read yet. */
export const needsZoho = <T,>(what: string): Feed<T> => waiting<T>(what, 'zoho')

/** ZF1: a live, read-only read from Zoho through the zoho-invoice function (Admin only there). Answers for the company that is open. */
async function zohoRead<T>(q: FinanceQuery, body: Record<string, unknown>): Promise<Feed<T>> {
  const t = activeTenant()
  if (companyOf(q.company) !== t.kind) return { state: 'other-company', company: q.company }
  const { data, error } = await supabase.functions.invoke('zoho-invoice', { body })
  if (error) return failed<T>(new Error(await zohoFunctionError(error)))
  return ready(data as T, 'erp')
}

/** ZF2: one Zoho report (Profit and Loss, Balance Sheet or Cash Flow) as sections with their lines. Read only, Admin only there. */
export interface ZohoReportSection { name: string; total: number | null; lines: { name: string; total: number | null }[] }
export type ZohoReportKind = 'pnl' | 'balancesheet' | 'cashflow'
export const zohoReport = (q: FinanceQuery, kind: ZohoReportKind) =>
  zohoRead<{ sections: ZohoReportSection[]; from: string; to: string }>(q, { action: 'report', kind, from: q.from, to: q.to })

/** ZF4: the open invoices Zoho Books shows, as the nightly check last read them (table zoho_receivables). The database lets only an Admin or the Zoho view tick read it. */
export interface ZohoOpenInvoice { id: string; customer: string; invoiceNo: string; invoiceDate: string | null; dueDate: string | null; total: number; balance: number; currency: string; status: string; fetchedAt: string }
export const zohoReceivables = (q: FinanceQuery) => plain<ZohoOpenInvoice[]>(q, async () => {
  const { data, error } = await supabase.from('zoho_receivables').select('zoho_invoice_id, contact_name, invoice_no, invoice_date, due_date, total, balance, currency, status, fetched_at').order('due_date', { ascending: true }).limit(1000)
  if (error) throw error
  return (data ?? []).map((r) => ({ id: r.zoho_invoice_id as string, customer: (r.contact_name as string) ?? '', invoiceNo: (r.invoice_no as string) ?? '', invoiceDate: r.invoice_date as string | null, dueDate: r.due_date as string | null,
    total: Number(r.total ?? 0), balance: Number(r.balance ?? 0), currency: (r.currency as string) ?? 'INR', status: (r.status as string) ?? '', fetchedAt: r.fetched_at as string }))
})

/** Net profit for a period, from Zoho's Profit and Loss. */
async function zohoNetProfit(q: FinanceQuery, from: string, to: string): Promise<{ net: number | null; failed?: Feed<never> }> {
  const r = await zohoRead<{ net_profit: number | null }>(q, { action: 'report', kind: 'pnl', from, to })
  if (r.state !== 'ready') return { net: null, failed: r as Feed<never> }
  return { net: r.data.net_profit }
}

/* ── Company scope for the plain reads ───────────────────────────────────────── */

function activeTenant(): { id: string | null; kind: CompanyKind } {
  const s = useAuthStore.getState()
  const c = s.companies.find((x) => x.id === s.activeCompanyId)
  return { id: s.activeCompanyId, kind: companyKindOf(c?.name) }
}

/** Plain reads answer only for the company that is open (the database scopes every read to it). */
async function plain<T>(q: FinanceQuery | null, run: (tenant: string | null) => Promise<T>): Promise<Feed<T>> {
  const t = activeTenant()
  if (q && companyOf(q.company) !== t.kind) return { state: 'other-company', company: q.company }
  try { return ready(await run(t.id)) } catch (e) { return failed<T>(e) }
}

type Rec = Record<string, unknown>
const s = (v: unknown): string => (v == null ? '' : String(v))
const n = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)
const d = (v: unknown): string => s(v).slice(0, 10)

async function pages(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<Rec[]> {
  const out: Rec[] = []
  for (let i = 0; i < 50; i++) {
    const { data, error } = await build(i * 1000, i * 1000 + 999)
    if (error) throw new Error(error.message)
    const rows = (data as Rec[]) ?? []
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

async function byIdsIn(table: string, cols: string, key: string, ids: string[]): Promise<Rec[]> {
  const uniq = [...new Set(ids.filter(Boolean))]
  const out: Rec[] = []
  for (let i = 0; i < uniq.length; i += 200) {
    const { data, error } = await supabase.from(table).select(cols).in(key, uniq.slice(i, i + 200))
    if (error) throw new Error(error.message)
    out.push(...((data as unknown as Rec[]) ?? []))
  }
  return out
}

/* ── Staff reads (Finance access, SQL 0942) ──────────────────────────────────── */

/**
 * Staff who were given Finance boxes in Detailed access read invoices, bills and bookings through the gated functions of SQL 0942
 * (each one checks the box for that page). Admin keeps the direct reads. Before 0942 is applied the function is missing and the
 * direct read runs, which the database's own row rules decide.
 */
const staffReads = (): boolean => useAuthStore.getState().profile?.role !== 'admin'
async function viaStaffRpc(fn: string, args: Record<string, unknown>, always = false): Promise<Rec[] | null> {
  if (!staffReads() && !always) return null
  const out: Rec[] = []
  for (let i = 0; i < 50; i++) {
    const { data, error } = await supabase.rpc(fn, args).range(i * 1000, i * 1000 + 999)
    if (error) { if (isMissing(error)) return null; throw new Error(error.message) }
    const rows = (data as Rec[] | null) ?? []
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}
type ArMode = 'open' | 'overdue' | 'proforma' | 'booking'
const arDocs = (mode: ArMode, from: string | null, to: string | null, booking: string | null = null) =>
  viaStaffRpc('fin_ar_docs', { p_mode: mode, p_from: from, p_to: to, p_booking: booking }, (mode === 'booking' || mode === 'proforma') && nvocc())
type BillMode = 'open' | 'period' | 'booking' | 'all'
async function billDocs(mode: BillMode, from: string | null, to: string | null, booking: string | null = null): Promise<BillLite[] | null> {
  const rows = await viaStaffRpc('fin_bill_docs', { p_mode: mode, p_from: from, p_to: to, p_booking: booking })
  return rows && rows.map(toBill)
}

/* ── Plain reads: invoices ───────────────────────────────────────────────────── */

const INVOICE_COLS = 'id, invoice_no, erp_ref, zoho_invoice_number, doc_kind, party_name, invoice_date, due_date, currency, grand_total, total_inr, status, zoho_status, paid_at, ff_shipment_id'

function toInvoice(r: Rec): InvoiceLite {
  const cur = s(r.currency) || 'INR'
  return {
    id: s(r.id), number: s(r.erp_ref) || s(r.invoice_no) || s(r.zoho_invoice_number) || '—', docKind: s(r.doc_kind), party: s(r.party_name) || 'Unknown',
    invoiceDate: d(r.invoice_date) || null, dueDate: d(r.due_date) || null, currency: cur,
    amount: n(r.grand_total ?? (cur === 'INR' ? r.total_inr : 0)), status: s(r.status), zohoStatus: s(r.zoho_status), paidAt: d(r.paid_at) || null, bookingId: s(r.ff_shipment_id) || null,
  }
}

/** Issued sales documents: Tax Invoices and Debit Notes that are locked (issued), not cancelled, not test. */
function issuedSales(tenant: string | null) {
  let q = supabase.from('invoices').select(INVOICE_COLS).eq('type', 'AR').in('doc_kind', ['Tax Invoice', 'Debit Note'])
    .not('locked_at', 'is', null).is('deleted_at', null).is('cancelled_at', null).eq('is_test', false)
  if (tenant) q = q.eq('tenant_id', tenant)
  return q
}

/** Open receivables: issued Tax Invoices and Debit Notes not yet paid, invoice date inside the period. Part-receipts are not netted here. */
export function receivables(q: FinanceQuery): Promise<Feed<InvoiceLite[]>> {
  return plain(q, async (tenant) => {
    const rows = (await arDocs('open', q.from, q.to)) ?? await pages((a, b) => issuedSales(tenant).is('paid_at', null).not('status', 'in', '("Cancelled","Void","Paid")')
      .gte('invoice_date', q.from).lte('invoice_date', q.to).order('due_date', { ascending: true }).range(a, b))
    return rows.map(toInvoice).filter((i) => i.zohoStatus !== 'Paid')
  })
}

/** Overdue as of a day: issued, due before that day, and not paid by that day. Same definition as the old overdue-invoices view. */
export function overdueAsOf(day: string, company: CompanyPick | null = null): Promise<Feed<InvoiceLite[]>> {
  return plain(company ? { company, from: day, to: day } : null, async (tenant) => {
    // F62: at RKS the one list of what customers owe (SQL 3360), proformas and invoices in Zoho only included
    if (featureOn('owed_one_figure')) {
      const owe = await customersOwe(true), part = company ? partOf(company) : undefined
      if (owe) return (owe.rows ?? []).filter((r) => r.part !== 'group' && (!part || (part === 'nvocc' ? !!r.nv : !!r.ff)) && !!r.due && r.due < day).map((r): InvoiceLite => ({
        id: r.id, number: r.no, docKind: r.kind, party: r.party, invoiceDate: r.date, dueDate: r.due, currency: r.currency, amount: r.balance, status: 'Overdue', zohoStatus: r.src === 'zoho' ? 'In Zoho only' : '', paidAt: null, bookingId: r.ff ?? r.nv ?? null,
      }))
    }
    const rows = (await arDocs('overdue', day, day)) ?? await pages((a, b) => issuedSales(tenant).lt('due_date', day).or(`paid_at.is.null,paid_at.gt.${day}`).not('status', 'in', '("Cancelled","Void")').order('due_date').range(a, b))
    return rows.map(toInvoice).filter((i) => i.paidAt !== null || (i.status !== 'Paid' && i.zohoStatus !== 'Paid'))
  })
}

/** Proformas raised in the period and not cancelled: shown apart as "billed on proforma", never counted as revenue. */
export function proformas(q: FinanceQuery): Promise<Feed<InvoiceLite[]>> {
  return plain(q, async (tenant) => {
    const rows = (await arDocs('proforma', q.from, q.to)) ?? await pages((a, b) => {
      let x = supabase.from('invoices').select(INVOICE_COLS).eq('type', 'AR').eq('doc_kind', 'Proforma').is('deleted_at', null).is('cancelled_at', null).eq('is_test', false)
        .gte('invoice_date', q.from).lte('invoice_date', q.to)
      if (tenant) x = x.eq('tenant_id', tenant)
      return x.order('invoice_date', { ascending: false }).range(a, b)
    })
    const list = rows.map(toInvoice), part = partOf(q.company)
    if (!part || !list.length) return list
    // Kinetic, Freight or NVOCC chosen at the top: a booking that is no freight job is NVOCC
    const { data } = await supabase.from('ff_shipments').select('id').in('id', [...new Set(list.map((r) => r.bookingId).filter((x): x is string => !!x))])
    const ff = new Set(((data ?? []) as { id: string }[]).map((r) => r.id))
    return list.filter((r) => (part === 'freight') === (!!r.bookingId && ff.has(r.bookingId)))
  })
}

/* ── Plain reads: vendor bills ───────────────────────────────────────────────── */

const BILL_COLS = 'id, bill_no, vendor_name, bill_date, currency, amount, status, ff_shipment_id'

async function billRows(tenant: string | null, filter: (x: ReturnType<typeof billBase>) => ReturnType<typeof billBase>): Promise<BillLite[]> {
  const rows = await pages((a, b) => filter(billBase(tenant)).order('bill_date', { ascending: false }).range(a, b))
  const [zoho, ships] = await Promise.all([
    byIdsIn('zoho_bills', 'bill_id, zoho_bill_id, zoho_bill_number, zoho_status', 'bill_id', rows.map((r) => s(r.id))).catch(() => [] as Rec[]),
    byIdsIn('ff_shipments', 'id, ref', 'id', rows.map((r) => s(r.ff_shipment_id))),
  ])
  const z = new Map(zoho.map((r) => [s(r.bill_id), r]))
  const ref = new Map(ships.map((r) => [s(r.id), s(r.ref)]))
  return rows.map((r) => {
    const zb = z.get(s(r.id))
    return toBill({ ...r, booking_ref: ref.get(s(r.ff_shipment_id)) ?? '', zoho_bill_id: zb?.zoho_bill_id, zoho_bill_number: zb?.zoho_bill_number, zoho_status: zb?.zoho_status })
  })
}
/** One vendor bill row (with its booking ref and Zoho match) → BillLite. */
function toBill(r: Rec): BillLite {
  return {
    id: s(r.id), billNo: s(r.bill_no), vendor: s(r.vendor_name) || 'Unknown', billDate: d(r.bill_date) || null, currency: s(r.currency) || 'INR', amount: n(r.amount),
    status: s(r.status), bookingId: s(r.ff_shipment_id) || null, bookingRef: s(r.booking_ref),
    zohoBillNo: s(r.zoho_bill_number) || s(r.zoho_bill_id), zohoStatus: s(r.zoho_status),
  }
}
function billBase(tenant: string | null) {
  let x = supabase.from('vendor_bills').select(BILL_COLS)
  if (tenant) x = x.eq('tenant_id', tenant)
  return x
}

/** Purchases: every vendor bill dated in the period (rejected ones left out). Other expenses live in Zoho. */
export function purchases(q: FinanceQuery): Promise<Feed<BillLite[]>> {
  return plain(q, async (tenant) => (await billDocs('period', q.from, q.to)) ?? billRows(tenant, (x) => x.neq('status', 'Rejected').gte('bill_date', q.from).lte('bill_date', q.to)))
}

/** Payables: vendor bills entered and not yet paid (all dates: what is owed now). Due dates come from Zoho. */
export function payables(q: FinanceQuery): Promise<Feed<BillLite[]>> {
  return plain(q, async (tenant) => (await billDocs('open', null, null)) ?? billRows(tenant, (x) => x.in('status', ['Entered', 'Matched', 'Variance'])))
}

/**
 * Bills not yet matched in Zoho: the engine counts cost only from bills matched in Zoho, so these are left out of actual cost
 * until they are. A bill counts as matched once Zoho has a bill number for it and its Zoho status is past Draft.
 */
export async function unmatchedBills(q: FinanceQuery | null): Promise<Feed<UnmatchedBill[]>> {
  const viaEngine = await fromEngine<UnmatchedBill[]>('Bills not yet matched in Zoho', engine.unmatchedBills && (() => engine.unmatchedBills!(q)))
  if (viaEngine.state !== 'waiting') return viaEngine
  return plain(q, async (tenant) => {
    const all = (await billDocs('all', null, null)) ?? await billRows(tenant, (x) => x.neq('status', 'Rejected'))
    return all
      .filter((b) => !b.zohoBillNo || !b.zohoStatus || b.zohoStatus === 'Draft')
      .map((b) => ({ ...b, reason: !b.zohoBillNo ? (b.zohoStatus ? 'Sent to Zoho, no Zoho bill number yet' : 'Not sent to Zoho') : 'Still a draft in Zoho' }))
  })
}

/* ── Plain reads: bookings (named columns only, no money columns) ────────────── */

const BOOKING_COLS = 'id, ref, customer_name, booking_type, mode, origin, port_of_loading, destination, agent_name, workflow_status, etd, pol_etd, created_at'

function toBooking(r: Rec): BookingLite {
  const pol = s(r.port_of_loading) || s(r.origin)
  return {
    id: s(r.id), ref: s(r.ref), customer: s(r.customer_name), direction: s(r.booking_type), mode: s(r.mode), lane: `${pol || '—'} → ${s(r.destination) || '—'}`,
    agent: s(r.agent_name), status: s(r.workflow_status) || 'Open', etd: d(r.pol_etd) || d(r.etd), created: d(r.created_at),
  }
}

export function bookingsByIds(ids: string[]): Promise<Feed<BookingLite[]>> {
  return plain(null, async () => ((await bookingLite(ids)) ?? await byIdsIn('ff_shipments', BOOKING_COLS, 'id', ids)).map(toBooking))
}
async function bookingLite(ids: string[]): Promise<Rec[] | null> {
  const uniq = [...new Set(ids.filter(Boolean))]
  if (!staffReads() && !nvocc()) return null
  const out: Rec[] = []
  for (let i = 0; i < uniq.length; i += 200) {
    const rows = await viaStaffRpc('fin_booking_lite', { p_ids: uniq.slice(i, i + 200) } as Record<string, unknown>, nvocc())
    if (rows === null) return null
    out.push(...rows)
  }
  return out
}

/** Jobs that have sailed (or were made in the period with no sailing date) and have no issued Tax Invoice yet. */
export async function unbilledJobs(q: FinanceQuery, today: string): Promise<Feed<UnbilledJob[]>> {
  const viaEngine = await fromEngine<UnbilledJob[]>('Unbilled jobs', engine.unbilledJobs && (() => engine.unbilledJobs!(q, today)))
  if (viaEngine.state !== 'waiting') return viaEngine
  return plain(q, async (tenant) => {
    const ships = await pages((a, b) => {
      let x = supabase.from('ff_shipments').select(BOOKING_COLS).eq('is_test', false).is('deleted_at', null).is('parent_id', null)
        .gte('created_at', q.from).lte('created_at', q.to + 'T23:59:59')
      if (tenant) x = x.eq('tenant_id', tenant)
      return x.order('id').range(a, b)
    })
    const live = ships.map(toBooking).filter((b) => !/cancel/i.test(b.status))
    const docs = await byIdsIn('invoices', 'ff_shipment_id, doc_kind, locked_at, deleted_at, cancelled_at, is_test, type', 'ff_shipment_id', live.map((b) => b.id))
    const billed = new Set<string>(), proforma = new Set<string>()
    for (const r of docs) {
      if (r.deleted_at || r.cancelled_at || r.is_test || s(r.type) !== 'AR') continue
      if (s(r.doc_kind) === 'Tax Invoice' && r.locked_at) billed.add(s(r.ff_shipment_id))
      if (s(r.doc_kind) === 'Proforma') proforma.add(s(r.ff_shipment_id))
    }
    const t = Date.parse(today + 'T00:00:00Z')
    return live
      .filter((b) => !billed.has(b.id) && (!b.etd || b.etd <= today))
      .map((b) => ({ ...b, hasProforma: proforma.has(b.id), daysSinceSailing: b.etd ? Math.round((t - Date.parse(b.etd + 'T00:00:00Z')) / 86_400_000) : null }))
      .sort((a, b) => (b.daysSinceSailing ?? -1) - (a.daysSinceSailing ?? -1))
  })
}

/** One booking with its invoices (every kind) and its vendor bills. */
export function bookingDocs(bookingId: string): Promise<Feed<{ booking: BookingLite | null; invoices: InvoiceLite[]; bills: BillLite[] }>> {
  return plain(null, async (tenant) => {
    const [ships, inv, bills] = await Promise.all([
      bookingLite([bookingId]).then((r) => r ?? byIdsIn('ff_shipments', BOOKING_COLS, 'id', [bookingId])),
      arDocs('booking', null, null, bookingId).then((r) => r ?? pages((a, b) => supabase.from('invoices').select(INVOICE_COLS).eq('ff_shipment_id', bookingId).is('deleted_at', null).eq('type', 'AR').order('invoice_date').range(a, b))),
      billDocs('booking', null, null, bookingId).then((r) => r ?? billRows(tenant, (x) => x.eq('ff_shipment_id', bookingId))),
    ])
    return { booking: ships[0] ? toBooking(ships[0]) : null, invoices: inv.map(toInvoice), bills }
  })
}

/* ── Engine reads (each one waits if its SQL is not applied) ────────────────────────────────── */

export const bookingProfit = (q: FinanceQuery) => fromEngine<BookingProfitRow[]>('Booking profit', engine.bookingProfit && (() => engine.bookingProfit!(q)))
export const profitByMonth = (q: FinanceQuery) => fromEngine<MonthProfitRow[]>('Profit by month', engine.profitByMonth && (() => engine.profitByMonth!(q)))
export const sales = (q: FinanceQuery, by: SalesBy) => fromEngine<SalesRow[]>(`Sales by ${by}`, engine.sales && (() => engine.sales!(q, by)))
export const agentProfit = (q: FinanceQuery) => fromEngine<AgentProfitRow[]>('Agent profit', engine.agentProfit && (() => engine.agentProfit!(q)))
export const rebates = (q: FinanceQuery) => fromEngine<RebateLine[]>('Rebates', engine.rebates && (() => engine.rebates!(q)))
export const gpPerTeu = (q: FinanceQuery, by: 'month' | 'customer' | 'lane') => fromEngine<GpPerTeuRow[]>('GP per TEU', engine.gpPerTeu && (() => engine.gpPerTeu!(q, by)))
export const fxGainLoss = (q: FinanceQuery) => fromEngine<FxRow[]>('Exchange gain/loss', engine.fx && (() => engine.fx!(q)))
export const leakage = (q: FinanceQuery) => fromEngine<LeakageRow[]>('Leakage', engine.leakage && (() => engine.leakage!(q)))
export const cashForecast = (q: FinanceQuery) => fromEngine<CashForecastRow[]>('Cash forecast', engine.cashForecast && (() => engine.cashForecast!(q)))
export const marginAlerts = (q: FinanceQuery) => fromEngine<MarginAlertRow[]>('Margin alerts', engine.marginAlerts && (() => engine.marginAlerts!(q)))
export const agentScorecard = (q: FinanceQuery) => fromEngine<AgentScoreRow[]>('Agent scorecard', engine.agentScorecard && (() => engine.agentScorecard!(q)))
export const customerProfit = (q: FinanceQuery) => fromEngine<CustomerProfitRow[]>('Customer profitability', engine.customerProfit && (() => engine.customerProfit!(q)))
export const bookingProfitOne = (id: string) => fromEngine<BookingProfitRow | null>('Profit of this booking', engine.bookingProfitOne && (() => engine.bookingProfitOne!(id)))

/* ── Owner dashboard ─────────────────────────────────────────────────────────── */

const sumSplit = (rows: { currency: string; amount: number }[]): Split => {
  const out: Split = {}
  for (const r of rows) out[r.currency] = (out[r.currency] ?? 0) + r.amount
  return out
}

/** Last day of the month before `ymd`. */
export function endOfLastMonth(ymd: string): string {
  const dt = new Date(ymd.slice(0, 7) + '-01T00:00:00Z')
  dt.setUTCDate(0)
  return dt.toISOString().slice(0, 10)
}

/**
 * The six owner figures, this month against last month. GP, GP per TEU, overdue receivables and payables due this week come from
 * the engine in one call (fin_owner_figures); net profit and the bank balance need Zoho. Before the engine's SQL is applied,
 * overdue receivables falls back to the plain read (per currency) and the rest wait for the engine.
 */
export async function ownerFigures(q: FinanceQuery, today: string): Promise<OwnerFigure[]> {
  type F = Feed<FigurePair<Money | Split | number>>
  const all = await fromEngine<OwnerEngineFigures>('Owner figures', engine.owner && (() => engine.owner!(q, today)))
  const pick = (what: string, get: (o: OwnerEngineFigures) => FigurePair<Money | null>): F =>
    all.state === 'ready' ? ready({ now: get(all.data).now ?? ZERO, before: get(all.data).before }, 'engine')
      : all.state === 'waiting' ? waiting(what) : (all as F)
  const overdue: F = all.state === 'waiting'
    ? await (async () => {
      const [now, before] = await Promise.all([overdueAsOf(today, q.company), overdueAsOf(endOfLastMonth(today), q.company)])
      if (now.state !== 'ready') return now as Feed<FigurePair<Split>>
      return ready<FigurePair<Split>>({ now: sumSplit(now.data), before: before.state === 'ready' ? sumSplit(before.data) : null })
    })()
    : pick('Overdue receivables', (o) => o.overdue)
  // ZF1: net profit and the bank balance are read live from Zoho (read only). If Zoho cannot answer, the tile says why.
  const lastFrom = endOfLastMonth(today).slice(0, 7) + '-01'
  const [bankRead, npNow, npBefore] = await Promise.all([
    zohoRead<{ accounts: { currency: string; balance: number }[] }>(q, { action: 'bank_balances' }),
    zohoNetProfit(q, q.from, q.to),
    zohoNetProfit(q, lastFrom, endOfLastMonth(today)),
  ])
  const bank: F = bankRead.state === 'ready'
    ? ready<FigurePair<Split>>({ now: sumSplit(bankRead.data.accounts.map((a) => ({ currency: a.currency, amount: a.balance }))), before: null })
    : (bankRead as unknown as F)
  const netProfit: F = npNow.failed ? (npNow.failed as unknown as F)
    : npNow.net == null ? failed<FigurePair<Split>>(new Error('Zoho answered, but its Profit and Loss has no net profit line for this period.'))
    : ready<FigurePair<Split>>({ now: { INR: npNow.net }, before: npBefore.net == null ? null : { INR: npBefore.net } })
  const rks = featureOn('freight_profit'), one = featureOn('owed_one_figure'), nv = nvocc()
  return [
    { key: 'gp', label: rks ? "Month's profit" : "Month's GP", hint: rks ? 'Bookings with every invoice in, by profit month. The same figures as Company report, Profit.' + (nv ? ' NVOCC bookings by the month of sailing, less empty moves.' : '') : 'Issued Tax Invoices, Debit and Credit Notes less bills matched in Zoho, by profit month.', feed: pick("This month's GP", (o) => o.gp) },
    { key: 'net_profit', label: rks ? 'Net profit in Zoho' : 'Net profit', hint: 'Zoho Books Profit and Loss for this month, against last month.', feed: netProfit },
    { key: 'bank_balance', label: 'Bank balance', hint: 'All active bank accounts as Zoho Books shows them now. Each currency kept apart.', feed: bank },
    { key: 'overdue_receivables', label: 'Overdue receivables', hint: one ? 'Tax invoices, unpaid proformas and older invoices in Zoho only, past their due date.' : 'Issued Tax Invoices and Debit Notes past due and not paid, at the invoice day\'s rate. Against the end of last month.', feed: overdue },
    { key: 'payables_due_week', label: 'Payables due this week', hint: 'Open vendor bills falling due in the next 7 days. Against the same week last month.', feed: pick('Payables due this week', (o) => o.payablesDueWeek) },
    { key: 'gp_per_teu', label: 'GP per TEU', hint: "This month's GP divided by its TEU.", feed: pick('GP per TEU', (o) => o.gpPerTeu) },
  ]
}

export { sumSplit }
