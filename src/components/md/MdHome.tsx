import { DocDropCard } from '../home/DocDropCard'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { withWish } from '../../lib/season'
import { monthName } from '../../lib/simpleBookings'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { useKycRequestsWaiting } from '../../lib/kycBlock'
import { approvalList, canPreApprove, requestTotal, type ApprovalRequest } from '../../lib/invoiceApprovals'
import { invoiceChanges, type InvoiceSnap } from '../../lib/invoiceChanges'
import { outstandingByCustomer, type Outstanding, type OwedRow } from '../../lib/outstandingByCustomer'
import { boxesOf, inrShort, sumInr } from '../../lib/companyReport'
import { mdName, mixOfShip, owedBesides, owedText, ratesMissing, soaByAgent, soaDo, type SoaAgent, type SoaLine } from '../../lib/mdHome'
import { InHero } from '../ui/heroSlot'
import { ActionList, HeroFigures, MoreRows, SplitBar } from '../ui/rksCards'
import { OPEN_BELL_APPROVALS } from '../layout/RksNotifications'
import { FreightNotRaisedCard, useFreightNotRaised } from '../finance/FreightNotRaised'
import { SalesYetToMakeCard, useSalesYetToMake } from '../finance/SalesYetToMake'
import { Card, OpsPage } from '../ops/ui'
import { HomeSection } from '../ops/HomeSections'
import { Pill } from '../ops/UrgentList'
import { useCompanyReport } from '../ops/useCompanyReport'
import { useEmptyOffload } from '../ops/EmptyOffload'
import { IcdPendencyCard, useIcdPendency } from '../ops/IcdPendency'
import { useMonthFigures } from '../ops/monthFigures'
import { arrivingNextDays, lineBookingPending, type FreeRow, type OpsBooking } from '../ops/data'
import { addDays, fmtDay, inr, isoDay, plural, todayIso, usd } from '../ops/format'
import { MdGo, MdNote, MdRow, MdRows, MdWait } from './MdRow'
import { GapPills } from './GapPills'
import { MdFreightCard } from './MdGoingOn'
import { useMdParts } from '../../lib/simpleView'

/**
 * Home of the MD view (mockups 1 and 2, 25 Dec 2026), the same for Capt. Khurana and Seema. The first row is what needs a decision or a figure
 * from them: proformas, bookings with buy, sell or freight terms missing, and the agents to settle. Then what is urgent, what arrives and what
 * is still to be offloaded. Everything Capt. Khurana had before stands under it: freight invoices not raised, containers and money.
 * RKS only; Kinetic's simple view and every other Home are drawn by RksAdminHome as before.
 */
type Owed = { inr: number; usd: number; n: number; customers: number } | null | undefined

const PHONE = '(max-width: 639px)'
function usePhone() {
  const [p, setP] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => { const m = window.matchMedia(PHONE), f = () => setP(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return p
}
/** Read once and again whenever the tab is shown. undefined while loading, null when it could not be read. */
export function useRead<T>(read: () => Promise<T | null>): T | null | undefined {
  const [v, setV] = useState<T | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    const go = () => { if (document.visibilityState === 'visible') void read().then((x) => { if (live) setV((was) => x ?? was ?? null) }, () => { if (live) setV((was) => was ?? null) }) }
    go()
    document.addEventListener('visibilitychange', go)
    return () => { live = false; document.removeEventListener('visibilitychange', go) }
  }, [read])
  return v
}
export const readAsks = async (): Promise<ApprovalRequest[] | null> => { const r = await approvalList(); return r.error ? null : r.rows.filter((x) => x.for_me || canPreApprove(x)) }
export const readOwed = async (): Promise<Outstanding | null> => { const { data, error } = await supabase.rpc('rks_invoice_report', { p_include_test: false }); return error ? null : outstandingByCustomer((data as OwedRow[] | null) ?? []) }
const readSoa = async (): Promise<SoaAgent[] | null> => { const { data, error } = await supabase.rpc('rks_soa_home'); return error ? null : soaByAgent((data as SoaLine[] | null) ?? []) }
/** Credit notes a DO waits for: an Admin says yes to them on Invoicing (SQL 3311). */
const readNotes = async (): Promise<number | null> => { const { data, error } = await supabase.rpc('rks_credit_notes_for_do', {}); return error || !Array.isArray(data) ? null : data.length }

export function MdHome({ err, ready, live, all, free, owed, collected }: { err: string; ready: boolean; live: OpsBooking[] | undefined; /** closed ones too, for the month's figures */ all: OpsBooking[] | undefined; free: FreeRow[] | undefined; owed: Owed; collected: { inr: number; usd: number; n: number } | null | undefined }) {
  const user = useCurrentUser()
  const phone = usePhone()
  const extra = useMdParts()
  const today = todayIso()
  const report = useCompanyReport()
  const asks = useRead(readAsks), out = useRead(readOwed), soa = useRead(readSoa), notes = useRead(readNotes) ?? 0, kyc = useKycRequestsWaiting(true).length
  const month = useMonthFigures(all)
  const requests = useApprovalsForMe().length
  const offload = useEmptyOffload(), pendency = useIcdPendency(), freightDue = useFreightNotRaised(), toMake = useSalesYetToMake()
  const missing = useMemo(() => (report ? ratesMissing(report) : report), [report])

  const linePending = live?.filter(lineBookingPending).length ?? 0, hold = live?.filter((b) => b.onHold).length ?? 0
  const arriving = live?.filter((b) => arrivingNextDays(b, today)).sort((a, b) => (isoDay(a.eta) ?? '').localeCompare(isoDay(b.eta) ?? ''))
  const ongoing = report?.ships.filter((s) => s.stage === 'ongoing')
  const oldest = asks?.length ? asks.map((r) => r.sent_at).sort()[0] : null
  const debit = soa?.filter((a) => a.months.some((m) => soaDo(m) === 'debit')).length ?? 0

  const here = free?.filter((r) => !r.returned && r.discharged)
  const parts = here && [
    { key: 'in', label: 'Inside free days', value: here.filter((r) => r.left !== null && r.left > 3).length, tone: 'a' as const, to: '/mnr-tracking' },
    { key: 'soon', label: 'Ending in 3 days', value: here.filter((r) => !(r.over > 0) && r.left !== null && r.left <= 3).length, tone: 'b' as const, to: '/detention?max=3' },
    { key: 'over', label: 'Over free days', value: here.filter((r) => r.over > 0).length, tone: 'danger' as const, to: '/detention?view=over' },
    { key: 'back', label: 'Empty returned', value: free!.filter((r) => !!r.returned).length, tone: 'muted' as const, to: '/mnr-tracking' },
  ]
  const noFree = here?.filter((r) => r.left === null).length ?? 0

  return (
    <OpsPage title={`${greeting()}, ${mdName(user?.name)}`} sub={todayLong()}>
      {err && <p className="ops-err">{err}</p>}
      <InHero>
        <HeroFigures testId="md-figures" items={[
          { label: phone ? 'Waiting for you' : 'Proformas waiting for you', value: asks?.length, note: oldest ? `oldest ${since(oldest)}` : asks ? 'nothing waits' : undefined, to: '/invoice-approvals' },
          { label: phone ? 'Ongoing' : 'Ongoing, sailed', value: ongoing?.length, note: ongoing ? `${plural(boxesOf(ongoing), 'container')} on the way` : undefined, to: '/company?tab=ships&stage=ongoing' },
          ...(month === null ? [] : [{ label: 'Bookings this month', value: month?.n, note: month ? `${month.teu} TEU` : undefined, to: '/company?tab=month' }]),
          phone ? { label: 'To receive', value: report ? inrShort(sumInr(report.receivable)) : undefined, note: report ? plural(report.receivable.length, 'invoice') : undefined, to: '/company?tab=money' }
            : { label: 'Agents to settle', value: soa?.length, note: soa ? (debit ? `${plural(debit, 'debit note')} to raise` : 'no debit note to raise') : undefined, to: '/soa' },
        ]} />
      </InHero>
      <DocDropCard />

      <div className="m-stagger grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-[1.15fr_1fr_1fr]" data-testid="md-first-row">
        <Card title={<Counted n={asks?.length}>Proformas for your decision</Counted>} right={<Link className="ops-link" to="/invoice-approvals">Invoicing</Link>}>
          {asks === undefined ? <MdWait /> : asks === null ? <MdNote bad>The proformas could not be read just now. Reload to try again.</MdNote>
            : !asks.length ? <MdNote>No proforma waits for you.</MdNote>
              : <Few rows={asks} draw={(r) => <AskRow key={r.id} r={r} out={out} />} />}
        </Card>
        <Card title={<Counted n={missing?.length}><span className="max-sm:hidden min-[1280px]:max-[1419px]:hidden">Buy, sell or freight terms missing</span><span className="hidden max-sm:inline min-[1280px]:max-[1419px]:inline">Rates or terms missing</span></Counted>} right={<Link className="ops-link whitespace-nowrap" to="/freight?view=rates">Enter rates</Link>}>
          {missing === undefined ? <MdWait /> : missing === null ? <MdNote bad>The rates could not be read just now. Reload to try again.</MdNote>
            : !missing.length ? <MdNote>Every open booking has its buy, sell and freight terms.</MdNote>
              : <Few rows={missing} more="/freight?view=rates" draw={({ ship: s, gap }) => <MdRow key={s.id} to={`/freight/${s.id}`} title={`${s.ref} · ${mixOfShip(s)}`}
                sub={`${s.pol || 'POL'} → ${s.pod_name}${s.stage === 'pipeline' ? (s.etd ? ` · sails ${shortDay(s.etd)}` : '') : s.eta ? ` · ${s.stage === 'ongoing' ? 'arrives' : 'arrived'} ${shortDay(s.stage === 'arrived' ? s.arrivedOn ?? s.eta : s.eta)}` : ''}`} end={<GapPills gap={gap} />} />} />}
        </Card>
        <Card className="md:max-xl:col-span-2" title={<Counted n={soa?.length}>SOA to settle</Counted>} right={<Link className="ops-link" to="/soa">Open SOA</Link>}>
          {soa === undefined ? <MdWait /> : soa === null ? <MdNote bad>The SOA list could not be read just now. Reload to try again.</MdNote>
            : !soa.length ? <MdNote>Every agent is settled.</MdNote>
              : <Few rows={soa} more="/soa" draw={(a) => <SoaRow key={a.id} a={a} />} />}
        </Card>
      </div>

      <div className="m-stagger grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="md-second-row">
        <Card title="Needs you today">
          {report === undefined || !ready ? <MdWait /> : <>
            {!report && <MdNote bad>What is urgent could not be read just now. Reload to try again.</MdNote>}
            {report && !report.urgent.length && !requests && !kyc && !notes && !linePending && !hold && <MdNote>Nothing needs you today.</MdNote>}
            <MdRows>
              {requests > 0 && <MdRow title="Requests to decide" sub="Asked by the staff" end={<Pill tone="danger">{requests}</Pill>} onClick={() => window.dispatchEvent(new Event(OPEN_BELL_APPROVALS))} />}
              {kyc > 0 && <MdRow to="/invoice-approvals" title="KYC approvals" sub="Customers without full KYC, asked by the staff" end={<Pill tone="danger">{kyc}</Pill>} />}
              {notes > 0 && <MdRow to="/invoice-approvals" title="Credit notes for a DO" sub="The DO waits for an Admin's yes" end={<Pill tone="danger">{notes}</Pill>} />}
              {report?.urgent.map((u) => <MdRow key={u.key} to={`/company?urgent=${u.key}`} title={u.title} sub={u.sub.replaceAll(', ', ' · ')} end={<Pill tone="danger">{u.rows.length}</Pill>} />)}
              {linePending > 0 && <MdRow to="/freight?view=line" title="Bookings yet to be received" sub="Waiting for the line's booking no." end={<Pill tone="warn">{linePending}</Pill>} />}
              {hold > 0 && <MdRow to="/freight?view=hold" title="On hold" sub="Paused bookings" end={<Pill>{hold}</Pill>} />}
            </MdRows>
          </>}
        </Card>
        <Card title="Arriving in the next 15 days" right={<Link className="ops-link" to="/freight?view=sheet">Arrival sheet</Link>}>
          {!ready || !arriving ? <MdWait /> : !arriving.length ? <MdNote>No import is due in the next 15 days.</MdNote>
            : <Few rows={arriving} draw={(b) => { const n = daysTo(isoDay(b.eta) ?? today, today), s = report?.ships.find((x) => x.id === b.id); return <MdRow key={b.id} to={`/freight/${b.id}`} testId="md-arriving" title={`${b.ref} · ${b.customer}`}
              sub={[s ? mixOfShip(s) : plural(b.containers, 'container'), s ? (s.dest === s.pod_name ? s.pod_name : `${s.pod_name}, ${s.dest}`) : b.pod].filter(Boolean).join(' · ')} end={<Pill tone={n < 0 ? 'danger' : n <= 7 ? 'accent' : 'muted'}>{n < 0 ? 'ETA passed' : n === 0 ? 'Today' : plural(n, 'day')}</Pill>} /> }} />}
        </Card>
        {offload !== null && <Card className="md:max-xl:col-span-2" title="Empty offloading status" right={<Link className="ops-link" to="/mnr-tracking">MNR</Link>}>
          {!offload ? <MdWait /> : !offload.rows.length ? <MdNote>No empty is waiting to be offloaded.</MdNote>
            : <Few rows={[...offload.rows].sort((a, b) => (a.left ?? 9999) - (b.left ?? 9999))} more="/mnr-tracking" draw={(r) => <MdRow key={r.ffId} to={`/freight/${r.ffId}`} title={`${r.ref} · ${r.balance} still out`} sub={(!r.lastDay ? 'Last day not known' : r.left === 0 ? 'Last day today' : `Last day ${shortDay(r.lastDay)}`) + (r.doOut === false ? ' · DO not released' : '')}
              end={<Pill tone={r.left === null ? 'muted' : r.left <= 0 ? 'danger' : r.left <= 5 ? 'warn' : 'muted'}>{r.left === null ? 'No date' : r.left < 0 ? `${plural(-r.left, 'day')} late` : r.left === 0 ? 'Today' : plural(r.left, 'day')}</Pill>} />} />}
        </Card>}
      </div>

      {extra.includes('freight') && <div className="m-stagger grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"><MdFreightCard /></div>}
      <HomeSection id="due" title="Due before arrival" parts={[
        !!toMake?.length && { key: 'tomake', n: toMake.length, node: <SalesYetToMakeCard rows={toMake} /> },
        freightDue !== null && { key: 'freight', n: freightDue?.rows.length, done: freightDue && !freightDue.rows.length ? { text: 'Freight invoices: all raised', note: freightDue.noEta ? `${plural(freightDue.noEta, 'booking')} with no ETA at POD not checked yet` : undefined } : null, node: <FreightNotRaisedCard data={freightDue} compact allTo="/freight?view=freightdue" /> },
      ]} />
      <HomeSection id="boxes" title="Containers" parts={[
        { key: 'containers', node: <Card title="Containers at destination" right={<Link className="ops-link" to="/mnr-tracking">MNR</Link>}><SplitBar parts={parts} note={noFree ? `${plural(noFree, 'container')} here with free days not set, so their last day cannot be counted.` : undefined} /></Card> },
        pendency !== null && { key: 'pendency', done: pendency && !pendency.atPort && !pendency.routes.length ? { text: 'ICD and port pendency: none', to: '/reports?view=mnr' } : null, node: <IcdPendencyCard data={pendency} /> },
      ]} />
      <HomeSection id="money" title="Money" parts={[
        { key: 'money', node: <Card title="Customers owe us" right={<Link className="ops-link" to="/finance/receivables">Receivables</Link>}>
          <div className="rkc-pad" data-testid="home-money-cards">
            <p className="text-[28px] font-bold leading-tight text-text">{owed === undefined ? '–' : owed === null ? '—' : inr(owed.inr)}</p>
            <p className="text-[12.5px] text-text-muted">{owed ? `${plural(owed.n, 'invoice')} · ${plural(owed.customers, 'customer')}${owed.usd ? ` · ${usd(owed.usd)}` : ''}` : ''}</p>
          </div>
          <ActionList rows={collected === undefined ? undefined : collected ? [{ key: 'in', title: 'Collected this month', sub: plural(collected.n, 'payment'), count: collected.usd ? `${inr(collected.inr)} + $${Math.round(collected.usd).toLocaleString('en-US')}` : inr(collected.inr), tone: 'ok', to: '/finance/reports/payments-received', button: 'Open' }] : []} empty="Nothing open." />
        </Card> },
        toMake?.length === 0 && { key: 'tomake', done: { text: 'Sales invoices: made for every purchase' }, node: null },
      ]} />
    </OpsPage>
  )
}

/** The first rows of a card, the rest behind one press; `more` = the page that lists them all, once they are many. */
export function Few<T>({ rows, draw, more, max = 3 }: { rows: T[]; draw: (r: T) => ReactNode; more?: string; max?: number }) {
  const [all, setAll] = useState(false)
  const long = more && rows.length > 10
  return <><MdRows>{(all ? rows : rows.slice(0, max)).map(draw)}</MdRows>
    {rows.length > max && <div className="border-t border-border px-3 pb-2 max-md:px-2">{long ? <Link to={more} className="rkc-link mt-2 inline-flex min-h-8 items-center text-[13px]">All {rows.length}</Link> : <MoreRows n={rows.length} max={max} all={all} onToggle={() => setAll((v) => !v)} />}</div>}</>
}
export const Counted = ({ n, children }: { n: number | undefined; children: ReactNode }) => <span className="inline-flex items-center gap-2"><span>{children}</span>{!!n && <span className="rkc-pill rkc-count">{n}</span>}</span>

/** One proforma: how much, what else this customer owes, and how much changed since it was last sent. */
export function AskRow({ r, out }: { r: ApprovalRequest; out: Outstanding | null | undefined }) {
  const [changed, setChanged] = useState<number | null>(null)
  useEffect(() => {
    if (!r.resent) return
    let live = true
    void Promise.resolve(supabase.rpc('rks_invoice_approval_changes', { p_approval: r.id })).then(({ data }) => { const x = data as { was: InvoiceSnap; now: InvoiceSnap } | null; if (live && x) setChanged(invoiceChanges(x.was, x.now).length) }, () => undefined)
    return () => { live = false }
  }, [r.id, r.resent])
  const other = out ? owedBesides(out, r.invoice_id) : null
  const sub = [`${r.currency === 'INR' ? '₹' : `${r.currency} `}${requestTotal(r).replace(/\.00$/, '')}`, other === null ? '' : other.length ? `customer also owes ${owedText(other)}` : 'nothing else owed',
    changed ? `${plural(changed, 'change')} since last time` : '', r.for_me ? '' : 'the checkers are not done yet'].filter(Boolean).join(' · ')
  return <MdRow testId="md-ask" to={`/invoice-approvals?open=${r.id}`} title={`${r.ref ?? r.doc_kind} · ${r.party ?? 'Customer'}`} sub={sub} end={<MdGo>Review</MdGo>} />
}

const DO = { fix: 'warn', approve: 'ok', debit: 'accent', send: 'accent', settle: 'muted' } as const
function SoaRow({ a }: { a: SoaAgent }) {
  const m = a.first, what = soaDo(m), more = a.months.length - 1
  const usdOf = (n: number) => `USD ${Math.round(n).toLocaleString('en-US')}`
  const sub = [monthName(m.month.slice(0, 7)), plural(m.bookings, 'booking'), m.credits ? `net ${usdOf(m.net)}` : m.rebate ? `rebate ${usdOf(m.rebate)}` : '', m.step !== 'Approved' && m.step !== 'Sent' && m.no_buy ? `${m.no_buy} ${m.no_buy === 1 ? 'needs' : 'need'} buy` : '', more ? `${plural(more, 'more month', 'more months')}` : ''].filter(Boolean).join(' · ')
  return <MdRow testId="md-soa" to={`/soa/${a.id}/${m.month.slice(0, 7)}`} title={a.name} sub={sub} end={<Pill tone={DO[what]}>{what === 'fix' ? `${m.to_fix} to fix` : what === 'approve' ? 'Ready' : what === 'debit' ? 'Raise debit note' : what === 'send' ? 'Mark as sent' : 'To settle'}</Pill>} />
}

const daysTo = (iso: string, today: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
/** 28 Dec, with the year only when it is not this one or the next few months */
const shortDay = (iso: string) => { const d = iso.slice(0, 10), t = todayIso(); return d < addDays(t, -300) || d > addDays(t, 300) ? fmtDay(d) : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) }
const since = (at: string) => { const h = Math.floor((Date.now() - Date.parse(at)) / 3_600_000); return h < 1 ? 'less than an hour' : h < 48 ? plural(h, 'hour') : plural(Math.floor(h / 24), 'day') }
export const greeting = () => { const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }
export const todayLong = () => withWish(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date()))
