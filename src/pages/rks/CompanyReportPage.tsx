import { us } from '../../lib/companyFigures'
import { useSoaNet } from '../../components/figures/SoaNetCard'
import { useShowAll } from '../../lib/exportAll'
import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { ChevronRight, Download, Siren } from 'lucide-react'
import { Button } from '../../components/ui/Button'
import { HeroFigures, MoreRows, SplitBar } from '../../components/ui/rksCards'
import { ErrorBoundary } from '../../components/ui/ErrorBoundary'
import { InHero } from '../../components/ui/heroSlot'
import { Card, OpsPage, Tabs } from '../../components/ops/ui'
import { EmptyOffloadCard, useEmptyOffload } from '../../components/ops/EmptyOffload'
import { IcdPendencyCard, useIcdPendency } from '../../components/ops/IcdPendency'
import { Pill, Ref, UrgentList } from '../../components/ops/UrgentList'
import { useCompanyReport } from '../../components/ops/useCompanyReport'
import { fmtDay, plural, todayIso } from '../../components/ops/format'
import { MdRow } from '../../components/md/MdRow'
import { DocPdf, docOf, type DocToOpen } from '../../components/md/DocPdf'
import { SpanPicker, spanLine } from '../../components/figures/FigCard'
import { useSpan } from '../../components/figures/useFigures'
import type { RepTab } from './ReportTabs'
import { useMdView, useSimpleView } from '../../lib/simpleView'
import { slideTo } from '../../lib/slideRow'
import { portShown } from '../../lib/portDisplay'
import { useIsAdmin } from '../../components/rks-booking/ui'
import { companyKindOf } from '../../lib/companyKind'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { noBill } from '../../lib/misReport'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { NV_PROFIT_RULE, PROFIT_RULE } from '../../lib/profitWords'
import { fundsOf, localPlace, type FundRow, type ProfitRow } from '../../lib/companyFunds'
import { useNoZoho } from '../../lib/zohoState'
import { billsWord, boxesAt, boxesOf, emptiesBack, inrShort, monthOf, routesOf, OWED_WORD, STAGE_WORD, sumInr, type BoxState, type OwedPart, type Report, type Ship, type Stage } from '../../lib/companyReport'
import { closedIn, closedProfit } from '../../lib/mdHomeKl'

/**
 * Company report (Siddharth, 23 Dec, for Capt. Khurana: "he needs to manage funds, inform customers, overlook everything going on, just
 * through the system"). Overview says everything in one screen; each other tab is one full report. All rules are in lib/companyReport.ts.
 */
const ReportTabs = lazy(() => import('./ReportTabs').then((m) => ({ default: m.ReportTabs })))
const REP: Record<RepTab, string> = { lines: 'Line statistics', lanes: 'Lane statistics', map: 'Trade lane map', turn: 'Turnaround', free: 'Free days and detention' }
const MonthEndTab = lazy(() => import('./MonthEndTab').then((m) => ({ default: m.MonthEndTab })))
const MisTab = lazy(() => import('../../components/reports/mis/MisTab').then((m) => ({ default: m.MisTab })))
type Tab = 'all' | 'mis' | 'md' | 'ships' | 'money' | 'funds' | 'profit' | 'bldo' | 'month' | 'boxes' | RepTab
const TABS: { id: Tab; label: string }[] = [{ id: 'all', label: 'Overview' }, { id: 'mis', label: 'MIS' }, { id: 'md', label: 'MD report' }, { id: 'ships', label: 'Shipments' }, { id: 'lines', label: 'Lines' }, { id: 'lanes', label: 'Lanes' }, { id: 'map', label: 'Map' }, { id: 'turn', label: 'Turnaround' }, { id: 'free', label: 'Free days' }, { id: 'money', label: 'Money' }, { id: 'funds', label: 'Funds' }, { id: 'profit', label: 'Profit' }, { id: 'bldo', label: 'BL and DO' }, { id: 'month', label: 'Month' }, { id: 'boxes', label: 'Containers' }]
const day = (d: string | null | undefined) => (d ? fmtDay(d) : '—')
const link = 'font-semibold text-link hover:underline'
const muted = 'text-[12.5px] text-text-muted'
const sheetWord = (n: number, ships: number) => `${plural(n, 'container')} · ${plural(ships, 'booking')}`

interface Col<T> { h: string; cell: (r: T) => ReactNode; right?: boolean; /** phone: the row's own line at the right of its title */ side?: boolean; /** left off the phone card */ wide?: boolean }
/** A table on a laptop; on a phone each row is a short card (first column the title). */
function List<T extends { id: string }>({ rows, cols, empty, max = 10, testId, fold }: { /** phone: one line per row, a tap opens the rest (F162, the MD view) */ fold?: boolean; rows: T[]; cols: Col<T>[]; empty: string; max?: number; testId?: string }) {
  const [all, setAll] = useShowAll()
  if (!rows.length) return <p className="px-5 py-6 text-[13px] text-text-muted">{empty}</p>
  const shown = all ? rows : rows.slice(0, max)
  const side = cols.find((c) => c.side)
  return (
    <div data-testid={testId}>
      <div className="overflow-x-auto max-md:hidden">
        <table className="w-full text-left text-[13px]">
          <thead><tr className="border-b border-border text-[12px] text-text-muted">{cols.map((c) => <th key={c.h} className={`px-4 py-2.5 font-medium ${c.right ? 'text-right' : ''}`}>{c.h}</th>)}</tr></thead>
          <tbody>{shown.map((r) => <tr key={r.id} className="border-b border-border align-top last:border-0">{cols.map((c) => <td key={c.h} className={`px-4 py-2.5 text-text ${c.right ? 'text-right tabular-nums' : ''}`}>{c.cell(r)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <ul className="divide-y divide-border md:hidden">{shown.map((r) => fold ? (
        <li key={r.id}><details className="group text-[13px]">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden"><span className="min-w-0 text-[14px]">{cols[0].cell(r)}</span><span className="flex shrink-0 items-center gap-1.5 tabular-nums">{side?.cell(r)}<ChevronRight size={16} aria-hidden="true" className="text-text-muted transition-transform group-open:rotate-90" /></span></summary>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 px-4 pb-3">{cols.slice(1).filter((c) => c !== side && !c.wide).map((c) => <div key={c.h} className="min-w-0"><dt className="text-[11.5px] text-text-muted">{c.h}</dt><dd className="text-text">{c.cell(r)}</dd></div>)}</dl>
        </details></li>
      ) : (
        <li key={r.id} className="px-4 py-3 text-[13px]">
          <div className="flex items-start justify-between gap-3"><div className="min-w-0 text-[14px]">{cols[0].cell(r)}</div>{side && <div className="shrink-0 text-right tabular-nums">{side.cell(r)}</div>}</div>
          <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5">{cols.slice(1).filter((c) => c !== side && !c.wide).map((c) => <div key={c.h} className="min-w-0"><dt className="text-[11.5px] text-text-muted">{c.h}</dt><dd className="text-text">{c.cell(r)}</dd></div>)}</dl>
        </li>
      ))}</ul>
      <div className="px-3 pb-2"><MoreRows n={rows.length} max={max} all={all} onToggle={() => setAll((v) => !v)} /></div>
    </div>
  )
}

const Party = ({ s }: { s: Ship }) => <><span className="block font-medium">{s.customer || '—'}</span>{s.shipper && <span className={`block ${muted}`}>Shipper: {s.shipper}</span>}</>
const stageTone: Record<Stage, 'accent' | 'warn' | 'ok' | 'muted'> = { pipeline: 'muted', ongoing: 'accent', arrived: 'warn', closed: 'ok' }
const StagePill = ({ s }: { s: Ship }) => <><Pill tone={stageTone[s.stage]}>{STAGE_WORD[s.stage]}</Pill>{s.byDate && <span className="mt-0.5 block text-[12px] text-danger">{s.stage === 'arrived' ? 'By ETA, arrival not entered' : 'By ETD, sailing not entered'}</span>}{s.ask && <span className="mt-0.5 block text-[12px] text-danger">{s.ask === 'sail' ? 'ETD passed, sailing not entered' : 'ETA passed, arrival not entered'}</span>}{s.hold && <span className="mt-0.5 block text-[12px] text-danger">On hold</span>}</>
const Paid = ({ s }: { s: Ship }) => (s.owed > 0 ? <span className="font-semibold text-danger">{inrShort(s.owed)}</span> : s.invoiced ? <span className="text-ok">Paid</span> : <span className="text-text-muted">Not invoiced</span>)

function Chips<T extends string>({ value, items, onPick, label }: { value: T; items: { v: T; label: string; n?: number }[]; onPick: (v: T) => void; label: string }) {
  return <div role="group" aria-label={label} className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">{items.map((i) => (
    <button key={i.v} type="button" aria-pressed={value === i.v} onClick={() => onPick(i.v)} className={`min-h-9 shrink-0 rounded-full border px-3 text-[13px] font-semibold ${value === i.v ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:bg-accent-tint'}`}>{i.label}{i.n !== undefined && <span className="ml-1.5 tabular-nums opacity-80">{i.n}</span>}</button>
  ))}</div>
}

/** Name and number rows for a summary card. */
function Lines({ rows }: { rows: { k: string; label: string; sub?: ReactNode; v: ReactNode; tone?: 'danger' | 'ok'; to?: string }[] }) {
  return <ul className="divide-y divide-border">{rows.map((r) => {
    const body = <><span className="min-w-0"><span className="block text-[13.5px] font-medium text-text">{r.label}</span>{r.sub && <span className={`block ${muted}`}>{r.sub}</span>}</span><span className={`flex shrink-0 items-center gap-1 text-[16px] font-bold tabular-nums ${r.tone === 'danger' ? 'text-danger' : r.tone === 'ok' ? 'text-ok' : 'text-text'}`}>{r.v}{r.to && <ChevronRight size={15} className="text-text-muted" aria-hidden="true" />}</span></>
    const cls = 'flex min-h-11 items-center justify-between gap-3 px-5 py-2.5'
    return <li key={r.k}>{r.to ? <Link to={r.to} className={`${cls} hover:bg-accent-tint`}>{body}</Link> : <div className={cls}>{body}</div>}</li>
  })}</ul>
}

const BOX_WORD: Record<BoxState, string> = { planned: 'Not sailed', sea: 'At sea', pod: 'Discharged at POD', enroute: 'On the way to FPOD', fpod: 'Arrived at FPOD', out: 'Out of port, at CFS', back: 'Empty returned', noentry: 'ETA passed, nothing entered' }
const countStates = (r: Report) => { const c = {} as Record<BoxState, number>; for (const s of r.open) for (const x of s.states) c[x] = (c[x] ?? 0) + 1; return c }
const ymAdd = (ym: string, n: number) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const ymWord = (ym: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`))

/** Port, then where the containers go: containers by stage. */
function RouteTable({ ships, onPick }: { ships: Ship[]; onPick?: (dest: string) => void }) {
  const n = (l: Ship[], st: Stage) => boxesAt(l, st) || <span className="text-text-muted">0</span>
  return (
    <table className="w-full text-left text-[13px]" data-testid="route-table">
      <thead><tr className="border-b border-border text-[12px] text-text-muted"><th className="px-5 py-2 font-medium">Containers going to</th><th className="px-2 py-2 text-right font-medium">Arrived</th><th className="px-2 py-2 text-right font-medium">Sailed</th><th className="px-2 py-2 text-right font-medium max-sm:pr-4 sm:px-2">To sail</th><th className="px-5 py-2 text-right font-medium max-sm:hidden">Total</th></tr></thead>
      {routesOf(ships).map((p) => <tbody key={p.pod}>
        <tr className="border-b border-border bg-surface-2/50"><th scope="colgroup" colSpan={5} className="px-5 py-1.5 text-[12px] font-semibold text-text">{p.pod} <span className="font-normal text-text-muted">{sheetWord(boxesOf(p.routes.flatMap((x) => x.ships)), p.routes.flatMap((x) => x.ships).length)}</span></th></tr>
        {p.routes.map((x) => <tr key={x.dest} className="border-b border-border last:border-0">
          <td className={`px-5 py-2.5 font-medium ${x.kind === 'none' ? 'text-danger' : 'text-text'}`}>{onPick ? <button type="button" className={`${link} text-left`} onClick={() => onPick(x.dest)}>{x.dest}</button> : <Link className="hover:underline" to={`/company?tab=ships&to=${encodeURIComponent(x.dest)}`}>{x.dest}</Link>}{x.kind === 'pod' && x.dest === p.pod && <span className={`block ${muted}`}>POD itself</span>}</td>
          <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{n(x.ships, 'arrived')}</td><td className="px-2 py-2.5 text-right tabular-nums">{n(x.ships, 'ongoing')}</td><td className="px-2 py-2.5 text-right tabular-nums max-sm:pr-4">{n(x.ships, 'pipeline')}</td><td className="px-5 py-2.5 text-right font-semibold tabular-nums max-sm:hidden">{boxesOf(x.ships)}</td>
        </tr>)}
      </tbody>)}
    </table>
  )
}

function Overview({ r, ym, urgent }: { r: Report; ym: string; /** the kind of urgent item a link from Home opened */ urgent: string | null }) {
  const f = useMemo(() => fundsOf(r), [r])
  const m = monthOf(r, ym), nx = monthOf(r, ymAdd(ym, 1)), c = countStates(r), here = r.open.filter((s) => s.type === 'Import' && s.stage === 'arrived'), noZoho = useNoZoho()
  const pipe = r.open.filter((s) => s.stage === 'pipeline'), pre = pipe.filter((s) => !s.firm), gone = r.open.filter((s) => s.stage !== 'pipeline' && !s.firm).length, inAll = sumInr(r.receivable), out = sumInr(r.payable), go = (t: Tab) => `/company?tab=${t}`
  const more = (t: Tab) => <Link className="ops-link" to={go(t)}>Full report</Link>
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card className="lg:col-span-2" title={<span className="inline-flex items-center gap-2 text-danger"><Siren size={17} aria-hidden="true" />Urgent: due in 5 days or late</span>}><UrgentList key={urgent ?? ''} urgent={r.urgent} open start={urgent} /></Card>
      <Card title="Where shipments are going" right={more('ships')}><RouteTable ships={r.open} /></Card>
      <div className="flex min-w-0 flex-col gap-3">
        <Card title={`Containers arriving in ${ymWord(ym)}`} right={more('month')}>
          <SplitBar parts={[{ key: 'a', label: 'Arrived', value: boxesOf(m.here), tone: 'ok' }, { key: 'l', label: 'Still to come', value: boxesOf(m.toCome), tone: 'b' }]} />
          <Lines rows={[
            { k: 'owed', label: 'Customers still owe on these', sub: plural(m.owedShips.length, 'booking'), v: inrShort(m.owed), tone: m.owed ? 'danger' : 'ok' },
            { k: 'next', label: `Arriving in ${ymWord(ymAdd(ym, 1)).split(' ')[0]}`, sub: `${plural(nx.imps.length, 'booking')}, ${nx.notInvoiced.length} not invoiced yet`, v: boxesOf(nx.imps) },
          ]} />
        </Card>
        <Card title="Firm and pre-bookings" right={<Link className="ops-link" to="/company?tab=ships&stage=pipeline">Full report</Link>}>
          <Lines rows={[
            { k: 'f', label: 'Firm', sub: r.kl ? 'Vessel or booking no. in, not sailed' : "Line's booking no. received, not sailed", v: pipe.length - pre.length, to: '/company?tab=ships&stage=firm' },
            { k: 'p', label: 'Pre-bookings', sub: r.kl ? 'No vessel or booking no. yet' : "Line's booking no. not received", v: pre.length, tone: pre.length ? 'danger' : undefined, to: '/company?tab=ships&stage=pre' },
            ...(gone ? [{ k: 'g', label: r.kl ? 'Sailed or arrived, vessel or booking no. missing' : 'Sailed or arrived, booking no. still missing', sub: 'With those on hold or delivered, which Home leaves out', v: gone, tone: 'danger' as const }] : []),
          ]} />
        </Card>
      </div>
      <Card title="Money" right={more('money')}>
        <Lines rows={[
          { k: 'in', label: 'To receive from customers', sub: `${plural(r.receivable.length, 'invoice')}, unpaid proformas included`, v: inrShort(inAll), to: '/company?tab=money' },
          { k: 'out', label: 'To pay lines and vendors', sub: r.noBills ? 'No bill is in the ERP' : `${plural(r.payable.length, 'open bill')}`, v: r.noBills ? 'Not entered' : inrShort(out), tone: r.noBills ? undefined : 'danger' },
          { k: 'n', label: 'Money needed, next 30 days', sub: `${inrShort(f.next30.come)} expected in`, v: r.noBills ? 'Not known' : inrShort(f.next30.need), tone: !r.noBills && f.next30.need > f.next30.come ? 'danger' : undefined, to: go('funds') },
          { k: 'g', label: r.kl ? 'Billed, no line or vendor invoice uploaded' : 'Billed, no line invoice uploaded', sub: plural(r.gaps.saleNoBuy.length, 'booking'), v: r.gaps.saleNoBuy.length, to: '/company?tab=money&show=saleNoBuy' },
          { k: 'h', label: r.kl ? 'Line or vendor invoices in, nothing billed' : 'Line invoices in, nothing billed', v: r.gaps.buyNoSale.length, tone: r.gaps.buyNoSale.length ? 'danger' : 'ok', to: '/company?tab=money&show=buyNoSale' },
          { k: 'z', label: 'Not linked to Zoho', ...(noZoho ? { sub: 'Zoho is not connected' } : {}), v: r.gaps.noZoho.length, to: '/company?tab=money&show=noZoho' },
        ]} />
      </Card>
      <Card title="BL and DO, arrived imports" right={more('bldo')}>
        <Lines rows={[
          { k: 'b', label: 'Release BL not received', v: here.filter((s) => !s.blOk && !emptiesBack(s)).length, tone: 'danger', to: go('bldo') },
          // Kinetic is the line on its NVOCC bookings, so there is no DO to receive: it is released or not
          ...(r.kl ? [{ k: 'n', label: 'DO not released', v: here.filter((s) => !s.doOut && !emptiesBack(s)).length, to: go('bldo') }] : [
            { k: 'd', label: 'DO not received from the line', v: here.filter((s) => !s.doIn && !s.doOut && !emptiesBack(s)).length, to: go('bldo') },
            { k: 'o', label: 'DO received, not released to the customer', v: here.filter((s) => s.doIn && !s.doOut && !emptiesBack(s)).length, to: go('bldo') }]),
          { k: 'x', label: 'DO released', v: here.filter((s) => s.doOut).length, tone: 'ok', to: go('bldo') },
        ]} />
      </Card>
      <Card className="lg:col-span-2" title={r.kl ? 'Containers right now' : 'Import containers right now'} right={more('boxes')}><BoxStrip c={c} /></Card>
      <AllReports kl={!!r.kl} />
    </div>
  )
}

/** Every other report page there is, by its own name (28 Dec: from the "Everything" page, which is gone from the menu). */
function AllReports({ kl }: { kl: boolean }) {
  const simple = useSimpleView() // the Customer summary is a page of the MD view
  const l: [string, string, string][] = [['Reports', 'Bookings, invoices, containers', '/reports'], ['Finance reports', 'Registers and statements', '/finance/reports'], ...(simple ? [['Customer summary', 'One customer, everything', '/customer-summary'] as [string, string, string]] : []),
    ['Customers', 'KYC, terms and contacts', '/customers?list=parties'], ['Local charges', 'Rates by port and by customer', '/local-charges'], ['Agents', kl ? 'Balance, ports and papers of each' : 'Bookings, contacts and papers of each', '/agents?list=agents'],
    ...(kl ? [['Fleet', 'Where our containers are, grade and age', '/fleet'], ['Free days & D&D', 'Detention by container', '/free-days?tab=dnd']] as [string, string, string][] : [])]
  return <Card className="lg:col-span-2" title="All reports"><nav aria-label="All reports" data-testid="all-reports"><ul className="grid grid-cols-1 border-t border-border sm:grid-cols-2 xl:grid-cols-3">
    {l.map(([t, sub, to]) => <MdRow key={to} title={t} sub={sub} to={to} end={<Pill>Open</Pill>} />)}
  </ul></nav></Card>
}

function BoxStrip({ c }: { c: Record<BoxState, number> }) {
  return <dl className="grid grid-cols-2 border-t border-border sm:grid-cols-4 xl:grid-cols-8" data-testid="box-strip">{(Object.keys(BOX_WORD) as BoxState[]).map((k) => <div key={k} className="flex flex-col-reverse justify-end px-5 py-3"><dt className={`text-[12.5px] leading-snug ${k === 'noentry' && c[k] ? 'text-danger' : 'text-text-muted'}`}>{BOX_WORD[k]}</dt><dd className="text-[24px] font-bold tabular-nums text-text">{c[k] ?? 0}</dd></div>)}</dl>
}

type ShipView = 'all' | Stage | 'firm' | 'pre'
function Shipments({ r, sp, set, save }: { r: Report; sp: URLSearchParams; set: (k: Record<string, string | null>) => void; save: Save }) {
  const stage = (sp.get('stage') ?? 'all') as ShipView, to = sp.get('to') ?? '', bare = sp.get('bill') === 'none' ? new Set(noBill(r).map((s) => s.id)) : null
  const of = (v: ShipView) => r.ships.filter((s) => (v === 'all' ? s.stage !== 'closed' : v === 'firm' ? s.stage === 'pipeline' && s.firm : v === 'pre' ? s.stage === 'pipeline' && !s.firm : s.stage === v))
  const rows = of(stage).filter((s) => (!to || s.dest === to) && (!bare || bare.has(s.id))).sort((a, b) => (a.eta ?? '9999').localeCompare(b.eta ?? '9999'))
  const excel = () => save('Shipment summary', ['Booking', 'Type', 'Stage', 'Shipper', 'Customer', 'Consignee', 'Line', 'Line booking no.', 'POL', 'POD', 'Going to', 'Containers', 'Vessel', 'ETD', 'ETA', 'HBL', 'MBL', 'CHA', 'Release BL', 'DO received', 'DO released', 'Pending payment'],
    rows.map((s) => [s.ref, s.type, STAGE_WORD[s.stage], s.shipper, s.customer, s.consignee, s.line, s.line_no, s.pol, s.pod_name, s.dest, s.n, s.vessel, day(s.etd), day(s.eta), s.hbl, s.mbl, s.cha, s.bl ? day(s.bl) : s.blOk ? 'Yes' : 'No', day(s.doIn), day(s.doOut), s.owed || '']))
  return <div className="space-y-3">
    <Card title="Containers by port and destination"><RouteTable ships={r.open} onPick={(d) => set({ to: d, stage: null })} /></Card>
    <Card title="Shipment summary" right={<Button size="sm" variant="secondary" onClick={excel}><Download size={14} /> Excel</Button>}>
      <div className="space-y-2 px-5 pb-2 pt-3">
        <Chips label="Stage" value={stage} onPick={(v) => set({ stage: v === 'all' ? null : v })} items={[{ v: 'all', label: 'All open', n: of('all').length }, { v: 'pipeline', label: 'Pipeline', n: of('pipeline').length }, { v: 'firm', label: 'Firm', n: of('firm').length }, { v: 'pre', label: 'Pre-booking', n: of('pre').length }, { v: 'ongoing', label: 'Ongoing', n: of('ongoing').length }, { v: 'arrived', label: 'Arrived', n: of('arrived').length }, { v: 'closed', label: 'Closed', n: of('closed').length }]} />
        <p className={muted}>{sheetWord(boxesOf(rows), rows.length)}{to && <> going to <b className="text-text">{to}</b> <button type="button" className={link} onClick={() => set({ to: null })}>Show all</button></>}{bare && <>, sailed with no line invoice yet <button type="button" className={link} onClick={() => set({ bill: null })}>Show all</button></>}</p>
      </div>
      <List testId="ship-rows" rows={rows} empty="No shipment here." cols={[
        { h: 'Booking', cell: (s) => <><Ref id={s.id} r={s.ref} /><span className={`block ${muted}`}>{s.type}</span></> },
        { h: 'Customer', cell: (s) => <Party s={s} /> },
        { h: 'Route', cell: (s) => <><span className="block">{(s.nv ? portShown(s.pol) : s.pol) || '—'} to {s.pod_name}</span>{(s.type === 'Import' || s.nv) && s.dest !== s.pod_name && <span className={`block ${s.destKind === 'none' ? 'text-[12.5px] text-danger' : muted}`}>{s.dest}</span>}</> },
        { h: 'Containers', right: true, cell: (s) => <>{s.n}{s.size ? <span className={`block ${muted}`}>{s.size}</span> : null}</> },
        { h: r.kl ? 'Line or vessel' : 'Line', cell: (s) => <>{!s.nv && <span className="block">{s.line || '—'}</span>}<span className={`block ${s.firm ? muted : 'text-[12.5px] text-danger'}`}>{s.nv ? s.vessel ?? 'No vessel yet' : s.line_no ?? 'No booking no.'}</span></> },
        { h: 'ETD', wide: true, cell: (s) => <span className="whitespace-nowrap">{day(s.etd)}</span> },
        { h: 'ETA', cell: (s) => <span className="whitespace-nowrap">{day(s.eta)}</span> },
        { h: 'Status', side: true, cell: (s) => <><StagePill s={s} />{s.toClose && <span className="mt-0.5 block text-[12px] text-danger">Empties back, to be closed</span>}</> },
        { h: 'Payment', cell: (s) => <Paid s={s} /> },
      ]} />
    </Card>
  </div>
}

type Save = (title: string, cols: string[], rows: (string | number | null | undefined)[][]) => void
function Money({ r, sp, set, save }: { r: Report; sp: URLSearchParams; set: (k: Record<string, string | null>) => void; save: Save }) {
  const show = (sp.get('show') ?? 'in') as 'in' | 'out' | 'buyNoSale' | 'saleNoBuy' | 'noZoho'
  const inAll = sumInr(r.receivable), out = sumInr(r.payable), g = show === 'buyNoSale' || show === 'saleNoBuy' || show === 'noZoho' ? r.gaps[show] : []
  const late = (n: number, due: string | null) => (due === null ? <span className="text-text-muted">No due date</span> : n > 0 ? <span className="text-danger">{plural(n, 'day')} late</span> : <span className="text-text-muted">Due {day(due)}</span>)
  const outs = [...r.payable, ...r.linePending], old = show === 'in' && sp.get('late') === '60', ins = old ? r.receivable.filter((x) => x.days > 60) : r.receivable
  const excel = () => (show === 'in' ? save('To receive', ['Invoice', 'Type', 'Customer', 'Booking', 'Date', 'Due', 'Days late', 'Amount INR'], ins.map((x) => [x.no, x.kind, x.party, x.ref, day(x.date), day(x.due), Math.max(0, x.days), x.inr]))
    : show === 'out' ? save('To pay', ['Bill', 'Vendor', 'Booking', 'Date', 'Due', 'Days late', 'Amount INR'], outs.map((x) => [x.no, x.party, x.ref, day(x.date), day(x.due), Math.max(0, x.days), x.inr]))
      : save('Missing links', [show === 'noZoho' ? 'Invoice' : 'What is there', show === 'noZoho' ? 'Party' : 'Customer', 'Booking', 'What is missing', 'Amount INR'], g.map((x) => [x.no, x.party, x.ref, x.note, x.inr])))
  const bills = outs.filter((p) => p.ref).length
  // F161 (25 Dec): on the MD view an invoice number opens its PDF. One that is only in Zoho has no file here, so it stays plain
  const md = useMdView(), [doc, setDoc] = useState<DocToOpen | null>(null)
  const No = ({ id, no, party, wrap }: { id: string; no: string; party?: string; wrap?: boolean }) => {
    const d = md ? docOf(r, id, no, party) : null, cls = `${wrap ? 'break-all ' : ''}font-semibold`
    return d ? <button type="button" className={`${cls} min-h-6 text-left text-link hover:underline max-md:min-h-10`} title="Open the PDF" onClick={() => setDoc(d)}>{no}</button> : <b className={cls}>{no}</b>
  }
  return <div className="space-y-3">
    <Card title="Money in and out">
      <Lines rows={[
        { k: 'in', label: 'To receive', sub: 'The same figure as Home, Invoicing and Finance', v: inrShort(inAll) },
        { k: 'out', label: 'To pay', sub: `${inrShort(sumInr(r.payable.filter((x) => x.days > 0)))} is past its due date`, v: inrShort(out), tone: 'danger' },
        { k: 'net', label: inAll >= out ? 'Left over after all bills' : 'Short, if every bill is paid', v: r.noBills ? 'Not known' : inrShort(Math.abs(inAll - out)), tone: r.noBills ? undefined : inAll >= out ? 'ok' : 'danger' },
      ]} />
    </Card>
    <Card title="What customers owe, by its parts"><Lines rows={(['tax', 'proforma', 'zoho', 'group'] as OwedPart[]).flatMap((k) => {
      const l = k === 'group' ? r.group : r.receivable.filter((x) => x.part === k)
      return l.length ? [{ k, label: k === 'group' && r.kl ? 'RKS and Fedrex, not counted' : OWED_WORD[k], sub: k === 'proforma' ? `${plural(l.length, 'invoice')}. The tax invoice is made once it is paid` : plural(l.length, 'invoice'), v: k === 'group' ? <span className="font-semibold text-text-muted">{inrShort(sumInr(l))}</span> : inrShort(sumInr(l)) }] : []
    })} /></Card>
    <Card title="Details" right={<Button size="sm" variant="secondary" onClick={excel}><Download size={14} /> Excel</Button>}>
      <div className="px-5 pb-2 pt-3"><Chips label="Show" value={show} onPick={(v) => set({ show: v === 'in' ? null : v })} items={[{ v: 'in', label: 'To receive', n: r.receivable.length }, { v: 'out', label: 'To pay', n: outs.length }, { v: 'buyNoSale', label: r.kl ? 'Line or vendor invoices, nothing billed' : 'Line invoices, nothing billed', n: r.gaps.buyNoSale.length }, { v: 'saleNoBuy', label: r.kl ? 'Billed, no line or vendor invoice' : 'Billed, no line invoice', n: r.gaps.saleNoBuy.length }, { v: 'noZoho', label: 'Not linked to Zoho', n: r.gaps.noZoho.length }]} /></div>
      {old && <p className={`px-5 pb-2 ${muted}`}>More than 60 days late, {inrShort(sumInr(ins))} <button type="button" className={link} onClick={() => set({ late: null })}>Show all</button></p>}
      {show === 'in' ? <List key="in" rows={ins} empty="Nothing to receive." cols={[
        { h: 'Invoice', cell: (x) => <>{No({ id: x.id, no: x.no, party: x.party })}<span className={`block ${muted}`}>{x.kind}</span></> },
        { h: 'Customer', cell: (x) => x.party || '—' },
        { h: 'Booking', cell: (x) => (x.where === 'zoho' ? <span className="text-text-muted">Only in Zoho</span> : <Ref id={x.ff} r={x.ref} />) },
        { h: 'Date', wide: true, cell: (x) => day(x.date) }, { h: 'Due', cell: (x) => late(x.days, x.due) },
        { h: 'Pending', right: true, side: true, cell: (x) => <b className="font-semibold">{inrShort(x.inr)}</b> },
      ]} /> : show === 'out' ? <>
        <p className={`px-5 pb-2 ${muted}`}>{bills} of {outs.length} are tied to a booking. The rest are bills in Zoho whose line invoice is not uploaded in the ERP.</p>
        <List key="out" rows={outs} empty="Nothing to pay." cols={[
          { h: 'Bill', cell: (x) => No({ id: x.id, no: x.no, party: x.party, wrap: true }) }, { h: 'Line or vendor', cell: (x) => x.party || '—' }, { h: 'For booking', cell: (x) => <Ref id={x.ff} r={x.ref} /> },
          { h: 'Date', wide: true, cell: (x) => day(x.date) }, { h: 'Due', cell: (x) => (x.inr === null ? <span className="text-text-muted">No bill in Zoho</span> : late(x.days, x.due)) },
          { h: 'Pending', right: true, side: true, cell: (x) => (x.inr === null ? <span className="text-text-muted">Not known</span> : <b className="font-semibold">{inrShort(x.inr)}</b>) },
        ]} /></> : <List key={show} rows={g} empty={show === 'buyNoSale' ? r.kl ? 'Every booking with a line or vendor invoice has been billed.' : 'Every booking with a line invoice has been billed.' : show === 'saleNoBuy' ? r.kl ? 'Every billed booking has a line or vendor invoice.' : 'Every billed booking has a line invoice.' : 'Nothing is missing.'} cols={[
        { h: show === 'noZoho' ? 'Invoice' : 'What is there', cell: (x) => No({ id: x.id, no: x.no, party: x.party, wrap: true }) }, { h: show === 'noZoho' ? 'Party' : 'Customer', cell: (x) => x.party || '—' }, { h: 'Booking', cell: (x) => <Ref id={x.ff} r={x.ref} /> }, { h: 'What is missing', cell: (x) => x.note },
        { h: 'Amount', right: true, side: true, cell: (x) => (x.inr === null ? '—' : inrShort(x.inr)) },
      ]} />}
    </Card>
    <DocPdf doc={doc} onClose={() => setDoc(null)} />
  </div>
}

const Missing = ({ m }: { m: string[] }) => (m.length ? <span className="text-[12.5px] text-danger">{m.join(', ')}</span> : <Pill tone="ok">Complete</Pill>)
const est = (v: number | null) => (v === null ? <span className="text-text-muted">Not known</span> : v ? inrShort(v) : <span className="text-text-muted">—</span>)
const weekWord = (k: string, label: string) => (k === '00' || k === 'zz' ? label : `Week of ${fmtDay(k)}`)

/** Money needed against money coming, week by week. Buy and sell are ocean freight; the line's locals are learned from past bills. */
/** The line of a freight booking; for our own containers the vessel. */
const lineOf = (s: Ship) => (s.nv ? s.vessel : s.line)

function Funds({ r, save }: { r: Report; save: Save }) {
  const md = useMdView(), soa = useSoaNet()
  const f = useMemo(() => fundsOf(r), [r]), short = f.next30.need - f.next30.come
  const learnt = f.lineLocal.map((a) => ({ ...a, id: `${a.line}|${a.place}` }))
  const rows = f.rows.map((x) => ({ ...x, id: x.ship.id })), weeks = f.weeks.map((w) => ({ ...w, id: w.key }))
  const notes = [f.noTerms ? `${plural(f.noTerms, 'booking')} with no MBL freight terms` : '', f.noBuy ? `${plural(f.noBuy, 'Collect booking')} with no buy` : '', f.noSlot ? `${plural(f.noSlot, 'NVOCC booking')} with no slot cost` : '', f.noNvTerms ? `${plural(f.noNvTerms, 'NVOCC booking')} without Prepaid or Collect` : '', f.noLocal.length ? `no past bill for ${f.noLocal.join(', ')}` : ''].filter(Boolean)
  const left = f.rows.filter((x) => x.freight === null || x.missing.includes('Sell')).length
  // our own containers have no line: slot cost, and terminal, port and haulage
  const W = r.kl ? { freight: 'Freight to line, or slot cost', locals: 'Line locals, or terminal, port and haulage' } : { freight: 'Freight to line', locals: 'Line locals' }
  const excel = () => save('Funds', ['Booking', 'Customer', 'Line', 'Going to', 'ETA', 'Containers', r.kl ? 'Freight terms' : 'MBL terms', W.freight, W.locals, 'Still to invoice', 'Missing'], f.rows.map((x) => [x.ship.ref, x.ship.customer, lineOf(x.ship), localPlace(x.ship), day(x.when), x.ship.n, x.terms.mbl, x.freight, x.locals, x.coming, x.missing.join(', ')]))
  return <div className="space-y-3">
    <Card title="Next 30 days">
      <Lines rows={[
        { k: 'n', label: 'Money needed', sub: r.kl ? 'Open bills, freight to lines on Collect shipments and line locals, and for NVOCC slot cost, terminal, port and haulage' : 'Open bills, freight to lines on Collect shipments, and line locals', v: r.noBills ? 'Not known' : inrShort(f.next30.need), tone: r.noBills ? undefined : 'danger' },
        { k: 'c', label: 'Money coming', sub: 'Unpaid customer invoices, and what is still to be invoiced', v: inrShort(f.next30.come) },
        { k: 'a', label: 'Agent SOA net', sub: 'Rebate credit with agents, less prepaid paid by them. Not in the figures here', v: soa ? us(soa.net) : soa === null ? 'Not known' : '…', tone: soa && soa.net < 0 ? 'danger' : undefined },
        { k: 's', label: short > 0 ? 'Short by' : 'Left over', sub: 'Bank balance is not counted', v: r.noBills ? 'Not known' : inrShort(Math.abs(short)), tone: r.noBills ? undefined : short > 0 ? 'danger' : 'ok' },
      ]} />
      {left > 0 && (
        <div className="border-t border-border bg-ers px-5 py-3" data-testid="funds-not-counted">
          <p className="text-[17px] font-bold leading-snug text-er">Freight not counted for {left} of {plural(f.rows.length, 'shipment')}</p>
          <p className="mt-0.5 text-[13px] text-text">Needed and coming will both rise once it is entered: {notes.join('; ')}. <Link className={link} to="/rates?view=missing">Enter the rates</Link></p>
        </div>
      )}
      {!left && notes.length > 0 && <p className="border-t border-border px-5 py-2.5 text-[12.5px] text-danger">Not counted yet, so needed and coming will both rise: {notes.join('; ')}.</p>}
    </Card>
    <Card title="Week by week, by ETA"><List rows={weeks} max={12} fold={md} empty="Nothing is due." testId="fund-weeks" cols={[
      { h: 'Week', cell: (w) => <b className="font-semibold">{weekWord(w.key, w.label)}</b> },
      { h: 'Bills open', right: true, cell: (w) => est(w.bills) }, { h: r.kl ? W.freight : 'Freight to lines', right: true, cell: (w) => est(w.freight) }, { h: W.locals, right: true, cell: (w) => est(w.locals) },
      { h: 'Needed', right: true, cell: (w) => <b className="font-semibold">{inrShort(w.need)}</b> }, { h: 'Coming', right: true, cell: (w) => <b className="font-semibold">{inrShort(w.come)}</b> },
      { h: 'Gap', right: true, side: true, cell: (w) => <b className={`font-semibold ${w.gap < 0 ? 'text-danger' : 'text-ok'}`}>{inrShort(w.gap)}</b> }, { h: 'Running total', right: true, cell: (w) => <span className={w.run < 0 ? 'text-danger' : 'text-ok'}>{inrShort(w.run)}</span> },
    ]} /></Card>
    <Card title="Each shipment still coming" right={<Button size="sm" variant="secondary" onClick={excel}><Download size={14} /> Excel</Button>}><List<FundRow & { id: string }> fold={md} rows={rows} empty={r.kl ? 'Nothing is on the way.' : 'No import is on the way.'} cols={[
      { h: 'Booking', cell: (x) => <><Ref id={x.ship.id} r={x.ship.ref} /><span className={`block ${muted}`}>{x.ship.customer}</span></> },
      { h: r.kl ? 'Line or vessel' : 'Line', cell: (x) => <>{lineOf(x.ship) || '—'}<span className={`block ${muted}`}>{localPlace(x.ship)}, {plural(x.ship.n, 'container')}</span></> }, { h: r.kl ? 'ETA, or ETD' : 'ETA', cell: (x) => day(x.when) },
      { h: r.kl ? 'Terms' : 'MBL', cell: (x) => x.terms.mbl ?? <span className="text-danger">Not set</span> }, { h: W.freight, right: true, cell: (x) => (x.terms.mbl === 'Prepaid' && !x.ship.nv ? <span className="text-text-muted">Prepaid</span> : est(x.freight)) }, { h: W.locals, right: true, cell: (x) => est(x.locals) },
      { h: 'To invoice', right: true, side: true, cell: (x) => est(x.coming) }, { h: 'Missing', cell: (x) => <Missing m={x.missing} /> },
    ]} /></Card>
    <Card title="Line locals learned, per container with GST"><List fold={md} rows={learnt} empty="No line bill is uploaded yet." cols={[
      { h: 'Line', cell: (a) => <b className="font-semibold">{a.line}</b> }, { h: 'To', cell: (a) => a.place }, { h: 'From bookings', cell: (a) => <span className="text-[12.5px]">{a.from.join(', ')}</span> }, { h: 'Per container', right: true, side: true, cell: (a) => <b className="font-semibold">₹{a.perBox.toLocaleString('en-IN')}</b> },
    ]} /></Card>
  </div>
}

function Profit({ r, save, loss, month, all }: { r: Report; save: Save; /** only what was closed in this month, as the figure on the MD Home counts it */ month?: string; /** only the bookings that made a loss (from the MIS) */ loss?: boolean; all: () => void }) {
  const f = useMemo(() => fundsOf(r), [r]), rows = f.profits.filter((p) => (!loss || (!p.missing.length && p.profit < 0)) && (!month || closedIn(p.ship, month))).map((p) => ({ ...p, id: p.ship.id }))
  const costs = r.kl ? 'Costs' : 'Line invoices', shut = f.profits.filter((p) => p.ship.stage === 'closed').length, only = month ? closedProfit(r, month) : null
  const excel = () => save('Profit', ['Booking', 'Customer', 'Type', r.kl ? 'Freight terms' : 'MBL terms', 'Sales without GST', `${costs} without GST`, 'Freight profit', 'Profit', 'Missing'], f.profits.map((p) => [p.ship.ref, p.ship.customer, p.ship.type, p.terms.mbl, Math.round(p.sales), Math.round(p.cost), p.frMargin === null ? '' : Math.round(p.frMargin), p.missing.length ? '' : Math.round(p.profit), p.missing.join(', ')]).concat(f.noBooking.map((x) => [`${x.what}, ${ymWord(x.month.slice(0, 7))}`, 'No booking', '', '', '', '', '', x.open ? '' : Math.round(Number(x.inr)), x.open ? 'Not complete' : ''])))
  return <div className="space-y-3">
    {only && <Card title={`Bookings closed in ${ymWord(month!)}`} right={<button type="button" className={link} onClick={all}>Show all months</button>}><Lines rows={[
      { k: 'm', label: 'Profit', sub: only.of ? `${only.n} of ${plural(only.of, 'booking')} have their sell and buy in, without GST` : 'No booking was closed in this month', v: only.n ? inrShort(only.inr) : only.of ? 'Not known' : '—', tone: only.n ? (only.inr < 0 ? 'danger' : 'ok') : undefined },
      ...(only.apart ? [{ k: 'a', label: 'Empty moves and other costs without a booking', sub: 'Already taken off above', v: inrShort(only.apart) }] : []),
    ]} /></Card>}
    <Card title="Profit so far"><Lines rows={[
      { k: 'p', label: 'Profit', sub: `${f.done.length} of ${plural(shut, 'closed booking')} have their sell and buy in, without GST`, v: r.noBills && !f.done.length ? 'Not known' : inrShort(f.profit), tone: r.noBills && !f.done.length ? undefined : f.profit < 0 ? 'danger' : 'ok' },
      { k: 's', label: 'On sales of', v: inrShort(f.sales) },
      ...(f.noBooking.length ? [{ k: 'e', label: 'Empty moves and other costs without a booking', sub: 'Already in the profit above', v: inrShort(f.apart), tone: f.apart < 0 ? 'danger' as const : undefined }] : []),
    ]} /><p className="border-t border-border px-5 py-2.5 text-[12.5px] text-text-muted">{PROFIT_RULE} Agent rebates are settled in the SOA and are not in here.{r.kl && ` ${NV_PROFIT_RULE}`}</p></Card>
    <Card title="Each booking" right={<Button size="sm" variant="secondary" onClick={excel}><Download size={14} /> Excel</Button>}>{loss && <p className={`px-5 pb-2 ${muted}`}>Only bookings that made a loss <button type="button" className={link} onClick={all}>Show all</button></p>}<List<ProfitRow & { id: string }> rows={rows} max={15} empty={loss ? 'No closed booking made a loss.' : month ? 'No booking was closed in this month.' : 'No booking has an invoice yet.'} cols={[
      { h: 'Booking', cell: (p) => <><Ref id={p.ship.id} r={p.ship.ref} /><span className={`block ${muted}`}>{p.ship.customer}</span></> }, { h: r.kl ? 'Terms' : 'MBL', cell: (p) => p.terms.mbl ?? <span className="text-danger">Not set</span> },
      { h: 'Sales', right: true, cell: (p) => inrShort(p.sales) }, { h: costs, right: true, cell: (p) => est(p.cost) },
      { h: "Line's freight check", cell: (p) => (p.diff === null ? <span className="text-text-muted">{p.ship.nv ? 'Our own containers' : p.terms.mbl === 'Prepaid' ? 'Prepaid' : p.lineFr ? 'Buy not entered' : '—'}</span> : Math.abs(p.diff) <= (p.should ?? 0) * 0.02 ? <Pill tone="ok">Matches</Pill> : <span className="text-danger">{inrShort(Math.abs(p.diff))} {p.diff > 0 ? 'more than agreed' : 'less than agreed'}</span>) },
      { h: 'Missing', cell: (p) => <Missing m={p.missing} /> }, { h: 'Profit', right: true, side: true, cell: (p) => (p.missing.length ? <span className="text-text-muted">{p.ship.stage === 'closed' ? 'Not complete' : 'When closed'}</span> : <b className={`font-semibold ${p.profit < 0 ? 'text-danger' : 'text-ok'}`}>{inrShort(p.profit)}</b>) },
    ]} /></Card>
  </div>
}

function BlDo({ r, sp, set, save }: { r: Report; sp: URLSearchParams; set: (k: Record<string, string | null>) => void; save: Save }) {
  const base = r.ships.filter((s) => s.stage === 'arrived' && s.type === 'Import'), left = base.filter((s) => emptiesBack(s) && (!s.blOk || !s.doOut)).length, exp = r.open.filter((s) => s.type === 'Export' && s.stage !== 'pipeline')
  const lists = { bl: base.filter((s) => !s.blOk && !emptiesBack(s)), do: base.filter((s) => !s.nv && !s.doIn && !s.doOut && !emptiesBack(s)), out: base.filter((s) => (s.doIn || s.nv) && !s.doOut && !emptiesBack(s)), done: base.filter((s) => s.doOut), all: base, exp }
  const v = (sp.get('bl') ?? 'all') as keyof typeof lists, rows = [...(lists[v] ?? base)].sort((a, b) => (a.arrivedOn ?? '').localeCompare(b.arrivedOn ?? ''))
  const yes = (d: string | null, ok = false) => (d ? <><Pill tone="ok">Yes</Pill><span className={`block ${muted}`}>{day(d)}</span></> : ok ? <Pill tone="ok">Yes</Pill> : <Pill tone="danger">No</Pill>)
  const excel = () => save('BL and DO', ['Booking', 'Customer', 'Shipper', 'Containers', 'Arrived', 'Release BL', 'DO received', 'DO released', 'DO valid till', 'Pending payment'], rows.map((s) => [s.ref, s.customer, s.shipper, s.n, day(s.arrivedOn), s.bl ? day(s.bl) : s.blOk ? 'Yes' : 'No', day(s.doIn), day(s.doOut), day(s.do_valid), s.owed || '']))
  return <Card title="Release BL and DO, per shipment" right={<Button size="sm" variant="secondary" onClick={excel}><Download size={14} /> Excel</Button>}>
    <div className="px-5 pb-2 pt-3"><Chips label="Show" value={v} onPick={(x) => set({ bl: x === 'all' ? null : x })} items={[{ v: 'all', label: 'Arrived imports', n: base.length }, { v: 'bl', label: 'Release BL pending', n: lists.bl.length }, { v: 'do', label: 'DO not received', n: lists.do.length }, { v: 'out', label: 'DO not released', n: lists.out.length }, { v: 'done', label: 'DO released', n: lists.done.length }, { v: 'exp', label: 'Exports', n: exp.length }]} />{left > 0 && <p className={`pt-2 ${muted}`}>Not counted as pending: {plural(left, 'booking')} with every empty back, where the BL or the DO was never marked.</p>}</div>
    <List key={v} rows={rows} max={15} empty="No shipment here." cols={[
      { h: 'Booking', cell: (s) => <><Ref id={s.id} r={s.ref} /><span className={`block ${muted}`}>{plural(s.n, 'container')}</span></> }, { h: 'Customer', cell: (s) => <Party s={s} /> },
      { h: v === 'exp' ? 'ETA' : 'Arrived', cell: (s) => <span className="whitespace-nowrap">{day(v === 'exp' ? s.eta : s.arrivedOn)}{s.byDate && <span className="block text-[12px] text-danger">By {s.stage === 'arrived' ? 'ETA' : 'ETD'}, not entered</span>}</span> },
      { h: v === 'exp' ? 'BL released' : 'Release BL', cell: (s) => <>{yes(s.bl, s.type === 'Import' && s.blOk)}{s.agentHold && !s.blOk && <span className="block text-[12px] text-danger">On hold by agent</span>}</> },
      ...(v === 'exp' ? [] : [{ h: 'DO received', cell: (s: Ship) => (s.nv ? <span className="text-text-muted">Own DO</span> : yes(s.doIn, !!s.doOut)) }, { h: 'DO released', cell: (s: Ship) => yes(s.doOut) }]),
      { h: 'Payment', right: true, side: true, cell: (s) => <Paid s={s} /> },
    ]} />
  </Card>
}

function Month({ r, ym, set }: { r: Report; ym: string; set: (k: Record<string, string | null>) => void }) {
  const m = monthOf(r, ym), t = (l: Ship[]) => sheetWord(boxesOf(l), l.length), max = Math.max(1, ...m.weeks.map((w) => w.all)), byDate = m.here.filter((s) => s.byDate), noZoho = useNoZoho()
  const now = r.today.slice(0, 7)
  return <div className="space-y-3">
    <Chips label="Month" value={ym} onPick={(v) => set({ m: v === now ? null : v })} items={[-1, 0, 1, 2].map((n) => ({ v: ymAdd(now, n), label: ymWord(ymAdd(now, n)) }))} />
    <div className="grid gap-3 lg:grid-cols-2">
      <Card title={`Containers arriving in ${ymWord(ym)}`}>
        <div className="grid grid-cols-3 divide-x divide-border border-b border-border text-center">{[['Total', m.imps], ['Arrived', m.here], ['Left', m.toCome]].map(([l, s]) => <div key={l as string} className="px-2 py-3"><p className="text-[28px] font-bold tabular-nums text-text">{boxesOf(s as Ship[])}</p><p className={muted}>{l as string}<span className="block">{plural((s as Ship[]).length, 'booking')}</span></p></div>)}</div>
        <ul className="space-y-2.5 px-5 py-4" aria-label="By week">{m.weeks.map((w) => <li key={w.label} className="grid grid-cols-[64px_1fr_72px] items-center gap-3 text-[13px]"><span className="text-text-muted">{w.label}</span><span className="flex h-3 overflow-hidden rounded-full bg-surface-2" aria-hidden="true"><span className="bg-ok" style={{ width: `${(w.here / max) * 100}%` }} /><span className="bg-accent" style={{ width: `${((w.all - w.here) / max) * 100}%` }} /></span><span className="text-right tabular-nums text-text">{w.here} of {w.all}</span></li>)}</ul>
        {byDate.length > 0 && <p className="border-t border-border px-5 py-2.5 text-[12.5px] text-danger">{t(byDate)} counted as arrived by ETA. Their arrival is not entered yet.</p>}
      </Card>
      <Card title="Funds to plan">
        <Lines rows={[
          { k: 'o', label: 'Customers still owe on these arrivals', sub: plural(m.owedShips.length, 'booking'), v: inrShort(m.owed), tone: m.owed ? 'danger' : 'ok' },
          { k: 'n', label: 'Arrivals with no invoice made yet', sub: `${plural(boxesOf(m.notInvoiced), 'container')}, amount not known until invoiced`, v: m.notInvoiced.length },
          { k: 'b', label: 'Line and vendor bills due this month', sub: r.noBills ? 'No bill is in the ERP' : billsWord(m.bills, noZoho), v: r.noBills ? 'Not entered' : inrShort(sumInr(m.bills)), tone: m.bills.length ? 'danger' : undefined },
          { k: 'old', label: 'Bills still open from earlier', v: r.noBills ? 'Not entered' : inrShort(sumInr(r.payable.filter((p) => !!p.due && p.due.slice(0, 7) < ym))), tone: r.noBills ? undefined : 'danger' },
          { k: 'r', label: 'Received this month, with TDS', v: inrShort(m.received), tone: 'ok' },
          { k: 't', label: 'Tax invoices raised', sub: plural(m.billedOut.length, 'invoice'), v: inrShort(m.billedOut.reduce((a, i) => a + Number(i.inr ?? i.total), 0)) },
        ]} />
      </Card>
      <Card title="Work done in the month">
        <Lines rows={[
          { k: 's', label: 'Sailed from POL', sub: plural(m.sailed.length, 'booking'), v: boxesOf(m.sailed) }, { k: 'a', label: 'Arrived at POD', sub: plural(m.here.length, 'booking'), v: boxesOf(m.here) },
          { k: 'd', label: 'DO released', sub: 'bookings', v: m.doOut.length }, { k: 'e', label: 'Empties returned', sub: 'containers', v: m.emptiesBack }, { k: 'c', label: 'Bookings closed', v: m.closed.length },
        ]} />
      </Card>
      <Card title="Where this month's containers go"><RouteTable ships={m.imps} /></Card>
    </div>
    <Card title={`Arrivals in ${ymWord(ym)}`}><List rows={[...m.imps].sort((a, b) => (a.arrivedOn ?? a.eta ?? '').localeCompare(b.arrivedOn ?? b.eta ?? ''))} empty="No import is due in this month." cols={[
      { h: 'Booking', cell: (s) => <><Ref id={s.id} r={s.ref} /><span className={`block ${muted}`}>{plural(s.n, 'container')}</span></> }, { h: 'Customer', cell: (s) => <Party s={s} /> }, { h: 'Going to', cell: (s) => s.dest },
      { h: 'ETA / arrived', cell: (s) => day(s.arrivedOn ?? s.eta) }, { h: 'Status', cell: (s) => <StagePill s={s} /> }, { h: 'Payment', right: true, side: true, cell: (s) => <Paid s={s} /> },
    ]} /></Card>
  </div>
}

function Containers({ r }: { r: Report }) {
  const icd = useIcdPendency(true), empty = useEmptyOffload(true), c = countStates(r)
  const boxes = (['sea', 'pod', 'enroute', 'fpod', 'out', 'noentry'] as BoxState[]).map((k) => ({ k, l: r.open.map((s) => ({ s, n: s.states.filter((x) => x === k).length })).filter((x) => x.n) }))
  const [k, setK] = useState<BoxState>('pod')
  const rows = (boxes.find((b) => b.k === k)?.l ?? []).map((x) => ({ ...x, id: x.s.id }))
  return <div className="space-y-3">
    <Card title={r.kl ? 'Containers right now' : 'Import containers right now'}><BoxStrip c={c} />
      <div className="border-t border-border px-5 pb-2 pt-3"><Chips label="Containers" value={k} onPick={setK} items={boxes.map((b) => ({ v: b.k, label: BOX_WORD[b.k], n: c[b.k] ?? 0 }))} /></div>
      <List key={k} rows={rows} empty="No container is here right now." cols={[
        { h: 'Booking', cell: (x) => <Ref id={x.s.id} r={x.s.ref} /> }, { h: 'Customer', cell: (x) => <Party s={x.s} /> }, { h: 'Line', cell: (x) => x.s.line || '—' }, { h: 'Going to', cell: (x) => x.s.dest }, { h: 'ETA', cell: (x) => day(x.s.eta) },
        { h: 'Containers', right: true, side: true, cell: (x) => <b className="font-semibold">{x.n} of {x.s.n}</b> },
      ]} />
    </Card>
    <IcdPendencyCard data={icd} />
    {empty !== null && <EmptyOffloadCard data={empty} to="/mnr-tracking" />}
  </div>
}

export function CompanyReportPage() {
  const rks = useAuthStore((s) => companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name) === 'rks'), kl = useAuthStore((s) => s.companies.some((c) => c.id === s.activeCompanyId && companyKindOf(c.name) === 'kinetic')), admin = useIsAdmin() && (rks || kl), logo = useCompanyBrand().logoUrl
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const [sp, setSp] = useSearchParams()
  const r = useCompanyReport(admin), [msg, setMsg] = useState('')
  const { span, set: setSpan, query } = useSpan()
  const md = useMdView(), tabRow = useRef<HTMLDivElement>(null), at = sp.get('tab')
  useLayoutEffect(() => { if (md) return slideTo(tabRow.current?.querySelector<HTMLElement>('[role="tablist"]') ?? null, '[aria-selected="true"]') }, [md, at])
  if (!admin) return <Navigate to="/home" replace />
  const tab = (TABS.some((t) => t.id === sp.get('tab')) ? sp.get('tab') : 'all') as Tab
  const set = (k: Record<string, string | null>) => { const n = new URLSearchParams(sp); for (const [a, b] of Object.entries(k)) if (b === null) n.delete(a); else n.set(a, b); setSp(n, { replace: true }) }
  // the period goes along from one tab with a period to the next
  const pick = (t: Tab) => { const n: Record<string, string> = t === 'all' ? {} : { tab: t }; if (t in REP) for (const k of ['period', 'pfrom', 'pto']) { const v = sp.get(k); if (v) n[k] = v } setSp(n) }
  const save: Save = (title, cols, rows) => { void downloadXlsx({ title, ...(rks ? sheetBrand('RKS Global Logistics') : sheetBrand(company, logo)), heading: [title, `As on ${r ? fmtDay(r.today) : ''}`], noGroups: true, cols: cols.map((label) => ({ label, group: 'Report' })), rows: rows.map((x) => x.map((v) => (v === null || v === undefined || v === '—' ? '' : String(v)))) }, `${rks ? 'RKS' : 'Kinetic'} ${title} ${r?.today ?? ''}.xlsx`).then(setMsg) }
  const st = (s: Stage) => r?.ships.filter((x) => x.stage === s) ?? []
  const fig = (s: Stage, note: string) => ({ label: STAGE_WORD[s], value: r ? st(s).length : undefined, note: r ? `${note} · ${plural(boxesOf(st(s)), 'container')}` : undefined, to: `/company?tab=ships&stage=${s}` })
  const ym = /^\d{4}-\d{2}$/.test(sp.get('m') ?? '') ? sp.get('m')! : r?.today.slice(0, 7) ?? ''
  // a tab that fails must not take the tab row with it, so the others stay one press away
  const safe = (body: ReactNode) => <ErrorBoundary where={`Company report: ${tab}`} resetKey={`${tab}:${sp.get('m') ?? ''}`}>{body}</ErrorBoundary>
  const tabRowEl = <div ref={tabRow}><Tabs tabs={TABS} value={tab} onChange={pick} /></div>
  // the MIS has a hero of its own (the month and what is left), so the page's title and figures give way to it
  if (tab === 'mis' && r) return <div className="ops space-y-3.5" data-testid="mis-tab">{tabRowEl}{safe(<Suspense fallback={<Card><div className="p-5" aria-busy="true"><span className="shimmer block h-10 rounded-chip" /></div></Card>}><MisTab r={r} sp={sp} set={set} /></Suspense>)}</div>
  // January change 41: read from what was kept on the 1st, so nothing of the day's report is waited for
  if (tab === 'md') return <OpsPage title="Month-end MD report" sub="The whole month as one PDF, ready on the 1st">{tabRowEl}{safe(<Suspense fallback={<Card><div className="p-5" aria-busy="true"><span className="shimmer block h-10 rounded-chip" /></div></Card>}><MonthEndTab /></Suspense>)}</OpsPage>
  // January changes 26 to 31 and 36: a period of their own, and nothing of the day's report is waited for
  if (tab in REP) { const t = tab as RepTab; return <OpsPage title="Company report" sub={`${REP[t]} · ${t === 'free' ? `As on ${fmtDay(todayIso())}` : spanLine(span)}`}>
    {t !== 'free' && <InHero><SpanPicker span={span} onPick={setSpan} /></InHero>}
    {tabRowEl}{safe(<Suspense fallback={<Card><div className="p-5" aria-busy="true"><span className="shimmer block h-10 rounded-chip" /></div></Card>}><ReportTabs tab={t} span={span} kl={kl} pick={sp.get('at')} query={query} /></Suspense>)}
  </OpsPage> }
  return (
    <OpsPage title="Company report" sub={r ? `As on ${fmtDay(r.today)}` : undefined}>
      {/* F162 (the MD view): the four boxes stand on Overview; the other tabs have them as one thin line, still links, so what was opened starts at the top */}
      <InHero>{md && tab !== 'all' ? <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-white/80" data-testid="company-stages-line">{(['pipeline', 'ongoing', 'arrived', 'closed'] as Stage[]).map((s) => <Link key={s} to={`/company?tab=ships&stage=${s}`} className="inline-flex min-h-8 items-center gap-1 text-white/85 no-underline hover:underline">{STAGE_WORD[s]} <b className="tabular-nums text-white">{r ? st(s).length : '–'}</b></Link>)}</p>
        : <HeroFigures testId="company-stages" items={[fig('pipeline', 'going to sail'), fig('ongoing', 'sailed'), fig('arrived', r?.open.some((s) => s.toClose) ? `at POD or beyond, ${r.open.filter((s) => s.toClose).length} only to close` : 'at POD or beyond'), fig('closed', 'DO out, empties back, paid')]} />}</InHero>
      {tabRowEl}
      {msg && <p role="alert" className="text-[13px] text-danger">{msg}</p>}
      {r === null ? <Card><p className="px-5 py-6 text-[13px] text-text">The report could not be read just now. Reload to try again.</p></Card>
        : r === undefined ? <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
          : safe(tab === 'ships' ? <Shipments r={r} sp={sp} set={set} save={save} /> : tab === 'money' ? <Money r={r} sp={sp} set={set} save={save} /> : tab === 'funds' ? <Funds r={r} save={save} /> : tab === 'profit' ? <Profit r={r} save={save} loss={sp.get('loss') === '1'} month={/^\d{4}-\d{2}$/.test(sp.get('m') ?? '') ? sp.get('m')! : undefined} all={() => set({ loss: null, m: null })} /> : tab === 'bldo' ? <BlDo r={r} sp={sp} set={set} save={save} />
            : tab === 'month' ? <Month r={r} ym={ym} set={set} /> : tab === 'boxes' ? <Containers r={r} /> : <Overview r={r} ym={r.today.slice(0, 7)} urgent={sp.get('urgent')} />)}
    </OpsPage>
  )
}
