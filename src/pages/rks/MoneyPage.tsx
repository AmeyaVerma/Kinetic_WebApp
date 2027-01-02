import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { stepsBackTo } from '../../lib/backState'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { dayWord, readFrom, rs, rsShort, type CompanyFigures, type FInvoice, type FReceipt, type Figures, type Span } from '../../lib/companyFigures'
import { fundsOf, type FundWeek } from '../../lib/companyFunds'
import type { OwedDoc } from '../../lib/customerFigures'
import { approvalList, canPreApprove, type ApprovalRequest } from '../../lib/invoiceApprovals'
import { ageing, BILL_WORD, billsIn, billState, billWords, saleState, total, type Aged, type Bill, type MoneyData } from '../../lib/moneyFigures'
import { Ageing } from '../../components/figures/Ageing'
import { FigCard, SpanPicker, spanLine } from '../../components/figures/FigCard'
import { FigTable, type Col } from '../../components/figures/FigTable'
import { SoaNetCard, SoaNetTable, useSoaNet } from '../../components/figures/SoaNetCard'
import { useCompanyFigures, useSpan } from '../../components/figures/useFigures'
import { useCompanyReport } from '../../components/ops/useCompanyReport'
import { Card, OpsPage } from '../../components/ops/ui'
import { fmtDay, plural, todayIso } from '../../components/ops/format'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { InHero } from '../../components/ui/heroSlot'
import { useAuthStore } from '../../store/useAuthStore'
import '../../components/figures/customers.css'

/**
 * Money: what came in and what is outstanding (January changes 14, 31 and 39), RKS and Kinetic, Admins only (SQL 4089 refuses everyone else).
 * Invoices and receipts of the period, Funds (the figures of the Company report's Funds tab, with the agent SOA net), Outstanding ageing. Tab, list and period stand in the address.
 */
type Tab = 'main' | 'funds' | 'ageing'
type View = 'sales' | 'receipts' | 'owed' | 'purchase'
const TABS: { key: Tab; label: string }[] = [{ key: 'main', label: 'Invoices and receipts' }, { key: 'funds', label: 'Funds' }, { key: 'ageing', label: 'Outstanding ageing' }]
const TITLE: Record<View, string> = { sales: 'Sales invoices', receipts: 'Receipts', owed: 'Outstanding', purchase: 'Purchase invoices' }
const inv = (ff: string | null, nv: string | null, id?: string) => (ff ? `/freight/${ff}?tab=invoicing${id ? `&invoice=${id}` : ''}` : nv ? `/nvocc/${nv}?tab=invoicing${id ? `&invoice=${id}` : ''}` : null)
const day = (s: string | null) => (s ? dayWord(s) : '')
const none = <span className="oex-mut">Not set</span>

export function MoneyPage() {
  const admin = useIsAdminView()
  return admin && (isRksCompany() || isKineticCompany()) ? <Page /> : <Navigate to="/home" replace />
}

const kept = new Map<string, MoneyData>()
/** undefined = loading, null = could not be read */
function useMoney(span: Span): MoneyData | null | undefined {
  const company = useAuthStore((s) => s.activeCompanyId), from = readFrom(span, todayIso()), key = `${company}|${from}`, [got, setGot] = useState<{ key: string; m: MoneyData | null } | null>(null)
  useEffect(() => {
    let live = true
    const put = (m: MoneyData | null) => { if (m) { kept.clear(); kept.set(key, m) } if (live) setGot((was) => ({ key, m: m ?? (was?.key === key ? was.m : null) })) }
    void Promise.resolve(supabase.rpc('money_figures', { p_from: from })).then(({ data, error }) => put(error ? null : (data as MoneyData)), () => put(null))
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return got?.key === key ? got.m : kept.get(key)
}

function Page() {
  const [sp] = useSearchParams(), { span, set, query } = useSpan(), { d, at } = useCompanyFigures(span), m = useMoney(span)
  const tab = TABS.find((t) => t.key === sp.get('tab'))?.key ?? 'main', v = sp.get('view'), view = v && v in TITLE ? (v as View) : null
  const link = (more: Record<string, string | null> = {}) => `/money${query(more)}`, asOn = tab !== 'main' || view === 'owed'
  const title = view ? TITLE[view] : tab === 'funds' ? 'Funds and cash position' : tab === 'ageing' ? 'Outstanding ageing' : 'Money'
  return <OpsPage title={title} sub={view ? (asOn ? `As on ${dayWord(todayIso())}` : spanLine(span)) : tab === 'funds' ? 'How much to arrange, and when' : tab === 'ageing' ? `As on ${dayWord(todayIso())}` : `What came in and what is Outstanding · ${spanLine(span)}`}>
    <InHero><div className="flex flex-wrap items-center gap-3">
      {view ? <Back to={link()} /> : <div role="group" aria-label="Money" className="oex-tabs">{TABS.map((t) => <Link key={t.key} className="oex-tab inline-flex items-center no-underline" aria-current={t.key === tab ? 'page' : undefined} aria-pressed={t.key === tab} role="button" to={link({ tab: t.key === 'main' ? null : t.key })}>{t.label}</Link>)}</div>}
      {!asOn && <SpanPicker span={span} onPick={set} />}
    </div></InHero>
    {tab === 'funds' && !view ? <FundsTab /> : m === null || d === null ? <p className="ops-err" role="alert">The figures could not be read just now. Reload to try again.</p>
      : !m || !d ? <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
        : <div className="space-y-4" data-testid={`money-${view ?? tab}`}>{tab === 'ageing' && !view ? <AgeingTab m={m} /> : view ? <List view={view} d={d} f={at(span)} m={m} span={span} /> : <Main d={d} f={at(span)} m={m} span={span} link={link} />}</div>}
  </OpsPage>
}
/** Back to where the list was opened from, as it was left. */
function Back({ to }: { to: string }) {
  const go = useNavigate(), [home] = useState(() => stepsBackTo('/home') === 1)
  return <Link to={home ? '/home' : to} className="ops-btn no-underline" data-testid="money-back" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; if (home || stepsBackTo('/money') === 1) { e.preventDefault(); go(-1) } }}><ArrowLeft size={15} aria-hidden="true" /> Back to {home ? 'Home' : 'Money'}</Link>
}

/** what waits for this person: undefined = loading, null = not known */
function useAsks() {
  const [a, setA] = useState<ApprovalRequest[] | null | undefined>(undefined)
  useEffect(() => { let live = true; void approvalList().then((r) => { if (live) setA(r.error ? null : r.rows.filter((x) => x.for_me || canPreApprove(x))) }, () => { if (live) setA(null) }); return () => { live = false } }, [])
  return a
}
interface BodyProps { d: CompanyFigures; f: Figures; m: MoneyData; span: Span }
function Main({ d, f, m, span, link }: BodyProps & { link: (more?: Record<string, string | null>) => string }) {
  const bills = billsIn(m, span), people = ageing(m.owed, m.today), asks = useAsks(), period = [spanLine(span)], sum = total(m.owed), notes = f.invoices.filter((i) => i.kind === 'Credit Note').length
  return <>
    <div className="cf-row cf-4">
      <FigCard label="Invoiced" testId="money-invoiced" value={rsShort(f.invoiced)} sub={`${plural(f.invoices.length - notes, 'sales invoice')}${notes ? `, ${plural(notes, 'credit note')} taken off` : ''}`} to={link({ view: 'sales' })} open="Open" />
      <FigCard label="Receipts" testId="money-receipts" value={rsShort(f.received)} sub={`${plural(f.receipts.length, 'receipt')}${f.receipts.some((r) => r.tds) ? ` · TDS ${rsShort(f.receipts.reduce((a, r) => a + r.tds, 0))} apart` : ''}`} to={link({ view: 'receipts' })} open="Open" />
      <FigCard label="Outstanding" testId="money-owed" value={rsShort(sum)} tone={sum ? 'cf-down' : ''} sub={m.owed.length ? `${plural(m.owed.length, 'invoice')} · ${plural(people.length, 'customer')} · as on today` : 'Nothing is Outstanding'} to={link({ view: 'owed' })} open="Open" />
      <FigCard label="Payables billed" testId="money-bills" value={rsShort(total(bills))} sub={bills.length ? `${billWords(bills)} ${bills.length === 1 ? 'purchase invoice' : 'purchase invoices'}` : 'No purchase invoice in this period'} to={link({ view: 'purchase' })} open="Open" />
    </div>
    <div className="cf-row cf-2">
      <FigTable<Aged> title="Outstanding by customer" testId="money-customers" period={[`As on ${dayWord(m.today)}`]} rows={people} id={(r) => r.key} max={6} empty="Nothing is Outstanding." to={(r) => `/customers?c=${encodeURIComponent(r.key)}`} cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'Invoices', num: true, v: (r) => r.n }, { head: 'Outstanding', num: true, strong: true, v: (r) => r.sum, fmt: rs }]} foot={people.length && people.length <= 6 ? 'No other customer has anything Outstanding.' : undefined} />
      <Card title="Pending your approval" right={asks?.length ? <Link to="/invoice-approvals" className="ops-btn no-underline">Open {plural(asks.length, 'invoice')} ›</Link> : undefined}>
        <div data-testid="money-asks">{asks === undefined ? <span className="shimmer m-5 block h-10 rounded-chip" /> : asks === null ? <p className="cf-foot">Could not be read just now.</p> : !asks.length ? <p className="cf-foot" style={{ paddingTop: 10 }}>No invoice is waiting for you.</p> : <div className="cf-table"><table className="oex-table keep"><thead><tr><th scope="col">Invoice</th><th scope="col">Customer</th><th scope="col" className="r">Amount</th></tr></thead>
          <tbody>{asks.slice(0, 6).map((a) => <tr key={a.id}><td><Link className="oex-link" to="/invoice-approvals">{a.ref || a.doc_kind}</Link>{a.booking && <span className="block text-[12px] text-text-muted">{a.booking}</span>}</td><td className="cf-wrap">{a.party || '—'}</td><td className="r cf-strong">{a.currency === 'INR' ? rs(a.total) : `${a.currency} ${a.total.toLocaleString('en-US')}`}</td></tr>)}</tbody></table></div>}</div>
      </Card>
    </div>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"><Receipts rows={f.receipts} d={d} period={period} short /><Sales rows={f.invoices} d={d} m={m} period={period} short /></div>
    <Purchases rows={bills} m={m} period={period} short />
  </>
}
function List({ view, d, f, m, span }: BodyProps & { view: View }) {
  const period = [spanLine(span)]
  if (view === 'receipts') return <Receipts rows={f.receipts} d={d} period={period} />
  if (view === 'owed') return <Owed m={m} />
  if (view === 'purchase') return <Purchases rows={billsIn(m, span)} m={m} period={period} />
  return <Sales rows={f.invoices} d={d} m={m} period={period} />
}

const STATE: Record<string, string> = { Paid: 'ok', 'Part paid': 'warn', Open: 'warn', Outstanding: 'bad', 'Past due': 'bad', 'Credit note': 'new' }
const pill = (s: string) => <span className={`cs-pill ${STATE[s]}`}>{s}</span>
const pick = <T,>(cols: (Col<T> | null)[]) => cols.filter((c): c is Col<T> => !!c), newest = <T extends { d: string | null }>(l: T[]) => [...l].sort((a, b) => (b.d ?? '').localeCompare(a.d ?? ''))
const at = (b: { nv: boolean; id: string } | undefined, id: string) => (b ? inv(b.nv ? null : b.id, b.nv ? b.id : null, id) : null)
const refs = (d: CompanyFigures) => new Map(d.bookings.map((b) => [b.id, b]))
interface ListProps<T> { rows: T[]; period: string[]; short?: boolean }
function Sales({ rows, d, m, period, short }: ListProps<FInvoice> & { d: CompanyFigures; m: MoneyData }) {
  const ref = refs(d), kind = (i: FInvoice) => (i.kind === 'Tax Invoice' ? m.kinds[i.id] ?? 'Tax Invoice' : i.kind)
  return <FigTable title={short ? 'Recent sales invoices' : 'Sales invoices'} testId="money-sales" period={period} rows={newest(rows)} id={(i) => i.id} max={short ? 6 : 25} empty="No sales invoice in this period." to={(i) => at(i.bk ? ref.get(i.bk) : undefined, i.z ? '' : i.id)}
    cols={pick<FInvoice>([{ head: 'Invoice', v: (i) => i.no }, { head: 'Date', v: (i) => i.d, file: (i) => day(i.d), show: (i) => day(i.d) }, { head: 'Customer', v: (i) => i.party, wrap: true }, short ? null : { head: 'Booking', v: (i) => (i.bk ? ref.get(i.bk)?.ref ?? '' : '') }, { head: 'Kind', v: kind }, short ? null : { head: 'Without GST', num: true, v: (i) => i.net, fmt: rs }, { head: 'Amount', num: true, strong: true, v: (i) => i.inr, fmt: rs }, { head: 'State', v: (i) => saleState(i, m.owed), show: (i) => pill(saleState(i, m.owed)) }])} />
}
function Receipts({ rows, d, period, short }: ListProps<FReceipt> & { d: CompanyFigures }) {
  const ref = refs(d)
  return <FigTable title={short ? 'Recent receipts' : 'Receipts'} testId="money-receipt-list" period={period} rows={newest(rows)} id={(r) => r.id} max={short ? 6 : 25} empty="No receipt in this period." to={(r) => at(r.bk ? ref.get(r.bk) : undefined, r.inv)}
    cols={pick<FReceipt>([{ head: 'Invoice', v: (r) => r.no }, { head: 'Date', v: (r) => r.d, file: (r) => day(r.d), show: (r) => day(r.d) }, { head: 'Customer', v: (r) => r.party, wrap: true }, short ? null : { head: 'Booking', v: (r) => (r.bk ? ref.get(r.bk)?.ref ?? '' : '') }, short ? null : { head: 'Mode', v: (r) => r.mode }, short ? null : { head: 'TDS', num: true, v: (r) => r.tds, fmt: rs }, { head: 'Amount', num: true, strong: true, v: (r) => r.inr, fmt: rs, tone: () => 'cf-up' }])} />
}
function Purchases({ rows, m, period, short }: ListProps<Bill> & { m: MoneyData }) {
  return <FigTable title={short ? 'Recent purchase invoices' : 'Purchase invoices'} testId="money-purchase" period={period} rows={newest(rows)} id={(b) => b.id} max={short ? 6 : 25} empty="No purchase invoice in this period." to={(b) => inv(b.ff, b.nv)}
    cols={[{ head: 'Invoice', v: (b) => b.no, wrap: true }, { head: 'Date', v: (b) => b.d, file: (b) => day(b.d), show: (b) => day(b.d) || none }, { head: 'Vendor', v: (b) => b.party, wrap: true }, { head: 'Booking', v: (b) => b.ref ?? '' }, { head: 'Kind', v: (b) => BILL_WORD[b.kind] ?? b.kind }, { head: 'Due', v: (b) => b.due, file: (b) => day(b.due), show: (b) => day(b.due) || none }, { head: 'Amount', num: true, strong: true, v: (b) => b.inr, fmt: rs }, { head: 'Left to pay', num: true, v: (b) => (b.bal < 1 ? 0 : b.bal), fmt: rs }, { head: 'State', v: (b) => billState(b, m.today), show: (b) => pill(billState(b, m.today)) }]}
    foot={<>With GST. A purchase invoice is the bill in Zoho, or the file uploaded on the booking while Zoho does not have it.{m.unread > 0 && ` ${plural(m.unread, 'uploaded file')} could not be read and ${m.unread === 1 ? 'is' : 'are'} not counted.`}</>} />
}
function Owed({ m }: { m: MoneyData }) {
  return <FigTable<OwedDoc> title="Outstanding" testId="money-owed-list" period={[`As on ${dayWord(m.today)}`]} rows={m.owed} id={(o) => o.id} max={25} empty="Nothing is Outstanding." to={(o) => inv(o.ff, o.nv, o.z ? undefined : o.id)}
    cols={[{ head: 'Invoice', v: (o) => o.no }, { head: 'Type', v: (o) => (o.z ? 'Zoho invoice' : o.kind) }, { head: 'Customer', v: (o) => o.party, wrap: true }, { head: 'Date', v: (o) => o.d, file: (o) => day(o.d), show: (o) => day(o.d) }, { head: 'Due', v: (o) => o.due, file: (o) => day(o.due), show: (o) => day(o.due) || none }, { head: 'Days late', num: true, sum: false, v: (o) => (o.due ? Math.max(0, o.late) : null), tone: (n) => (n ? 'cf-down' : '') }, { head: 'Outstanding', num: true, strong: true, v: (o) => o.inr, fmt: rs }]}
    foot="Invoices not fully paid, and approved proformas not paid yet. RKS and Kinetic between themselves are left out." />
}
function AgeingTab({ m }: { m: MoneyData }) {
  const l = ageing(m.owed, m.today), sum = (k: 'a' | 'b' | 'c' | 'sum') => l.reduce((a, r) => a + r[k], 0), who = (k: 'a' | 'b' | 'c') => { const n = l.filter((r) => r[k]).length; return n ? plural(n, 'customer') : 'None' }
  return <><div className="cf-row cf-4"><FigCard label="0 to 30 days" value={rsShort(sum('a'))} sub={who('a')} /><FigCard label="31 to 60 days" value={rsShort(sum('b'))} sub={who('b')} /><FigCard label="Over 60 days" value={rsShort(sum('c'))} tone={sum('c') ? 'cf-down' : ''} sub={who('c')} /><FigCard label="Outstanding" value={rsShort(sum('sum'))} sub={`${plural(m.owed.length, 'invoice')} · ${plural(l.length, 'customer')}`} to="/money?view=owed" open="Open" /></div><Ageing owed={m.owed} today={m.today} /></>
}

const weekOf = (w: FundWeek) => (w.key === '00' || w.key === 'zz' ? w.label : `Week of ${fmtDay(w.key)}`), gap = (n: number) => (n < 0 ? 'cf-down' : n > 0 ? 'cf-up' : '')
/** The figures of the Company report's Funds tab (live since 24 Dec), with the agent SOA net beside them. */
function FundsTab() {
  const r = useCompanyReport(), n = useSoaNet(), f = useMemo(() => (r ? fundsOf(r) : null), [r])
  if (r === null) return <p className="ops-err" role="alert">The figures could not be read just now. Reload to try again.</p>
  if (!r || !f) return <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
  const { need, come } = f.next30, short = need - come, left = f.rows.filter((x) => x.freight === null || x.missing.includes('Sell')).length, today = dayWord(todayIso())
  return <div className="space-y-4" data-testid="money-funds">
    <div className="cf-row cf-4">
      <FigCard label="Payables next 30 days" testId="funds-need" value={r.noBills ? null : rsShort(need)} tone="cf-down" sub={r.kl ? 'Open bills, freight to lines on Collect, line locals, and NVOCC slot and terminal cost' : 'Open bills, freight to lines on Collect, line locals'} />
      <FigCard label="Receivables next 30 days" testId="funds-come" value={rsShort(come)} tone="cf-up" sub="Outstanding, and still to invoice" />
      <FigCard label={short > 0 ? 'Funds to arrange' : 'Left over'} testId="funds-short" value={r.noBills ? null : rsShort(Math.abs(short))} tone={short > 0 ? 'cf-miss' : 'cf-up'} sub="Bank balance is not counted" />
      <SoaNetCard n={n} />
    </div>
    {left > 0 && <Card title="Not counted yet"><p className="cf-foot" data-testid="funds-left" style={{ paddingTop: 4 }}><b className="font-semibold text-text">Freight not counted for {left} of {plural(f.rows.length, 'shipment')}</b> with no sell or buy. Both sides rise once the rates are entered. <Link className="oex-link" to="/rates?view=missing">Enter the rates ›</Link></p></Card>}
    <FigTable<FundWeek> title="Week by week, by ETA" testId="funds-weeks" period={[`As on ${today}`]} rows={f.weeks} id={(w) => w.key} max={10} empty="Nothing is due." cols={[{ head: 'Week', v: weekOf, show: weekOf }, { head: 'Payables', num: true, v: (w) => Math.round(w.need), fmt: rs }, { head: 'Receivables', num: true, v: (w) => Math.round(w.come), fmt: rs }, { head: 'Gap', num: true, v: (w) => Math.round(w.gap), fmt: rs, tone: gap }, { head: 'Running total', num: true, sum: false, v: (w) => Math.round(w.run), fmt: rs, tone: gap }]}
      foot={<>Each shipment and what goes into every week is in the <Link className="oex-link" to="/company?tab=funds">Company report, Funds</Link>.</>} />
    {n && <SoaNetTable n={n} kl={r.kl} today={today} />}
  </div>
}
