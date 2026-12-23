import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { readNvBoxes } from '../../lib/mnrBoxes'
import { portShown } from '../../lib/portDisplay'
import type { MnrBox } from '../../lib/rksMnr'
import type { Report } from '../../lib/companyReport'
import { boxesOf } from '../../lib/companyReport'
import { Card } from '../ops/ui'
import type { HomeCards } from '../ops/homeCards'
import type { HomePart } from '../ops/HomeSections'
import type { OpsBooking } from '../ops/data'
import { monthFigures, useMonthFigures } from '../ops/monthFigures'
import { arrivalWords, daysBetween, fmtDay, isoDay, plural } from '../ops/format'
import { HeroFigures, Meters, MoreRows } from '../ui/rksCards'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { useDataStore } from '../../store/useDataStore'
import { useKlBlPending } from '../kinetic/KlBlPending'
import { CutoffsCard, FleetByPortCard, NvStepsCard, type KlNvoccHome } from '../../pages/kinetic/KlHome'
import { homeApprovals, nvIsOpen, nvMonth, nvSailing, nvToClose, type HomeNvBooking } from '../../pages/kinetic/klHome'

/**
 * Kinetic's NVOCC half of the Home (Siddharth, 24 Dec: "make kinetic look and function like i like things"). It fills the slots of the RKS Home
 * (ops/RksAdminHome) instead of standing above it as a second Home: one "Needs you today", one Arriving and Sailing card, one set of containers. A figure
 * shows once, a card with nothing in it is one line, long lists show five.
 */
type TodoRow = { key: string; title: string; sub?: string; count?: number; tone: 'warn' | 'danger' | 'accent'; to?: string }
export type WeekItem = { key: string; iso: string; title: string; sub: string; chip: ReactNode; to: string }
export interface KlHomeParts {
  hero: (ongoing: Report | null | undefined) => ReactNode; actions: ReactNode; error: string
  /** undefined while loading */ todo: TodoRow[] | undefined
  week: { arriving: WeekItem[]; sailing: WeekItem[]; noEta: number } | undefined
  /** NVOCC boxes at destination, added to the freight ones */ boxes: { inside: number; soon: number; over: number; back: number } | null | undefined
  due: (HomePart | false)[]; /** invoices from the old ERP with no paid status: the money card says they are not in its total */ oldInvoices: number; containers: (HomePart | false)[]; data: (HomePart | false)[]; nvList: boolean
}
const nvPath = (b: { ref: string; id: string }, tab = '') => `/nvocc/${encodeURIComponent(b.ref || b.id)}${tab ? `?tab=${tab}` : ''}`

/** NVOCC bookings that have sailed with no invoice made, longest first. An invoice brought over from the old ERP counts as made. */
function useNvNotRaised(on: boolean, rows: HomeNvBooking[] | undefined, today: string) {
  const [has, setHas] = useState<{ made: Set<string>; unpaid: number; old: number } | null | undefined>(undefined)
  useEffect(() => {
    if (!on) { setHas(null); return }
    let live = true
    void Promise.resolve(supabase.from('invoices').select('booking_id, status, paid_at, due_date, made_in_erp').eq('type', 'AR').not('booking_id', 'is', null).is('deleted_at', null).limit(5000)).then(({ data, error }) => {
      if (!live) return
      const l = ((data ?? []) as { booking_id: string; status: string | null; paid_at: string | null; due_date: string | null; made_in_erp: boolean | null }[]).filter((i) => !['Cancelled', 'Void'].includes(i.status ?? ''))
      const issued = l.filter((i) => i.status !== 'Draft')
      setHas(error ? null : { made: new Set([...issued, ...l.filter((i) => !i.made_in_erp)].map((i) => i.booking_id)), unpaid: issued.filter((i) => !i.paid_at && i.status !== 'Paid' && !!i.due_date && i.due_date.slice(0, 10) < today).length, old: l.filter((i) => !i.made_in_erp && i.status === 'Draft').length })
    }, () => { if (live) setHas(null) })
    return () => { live = false }
  }, [on, today])
  return useMemo(() => (has === null ? null : !has || !rows ? undefined
    : { unpaid: has.unpaid, old: has.old, rows: rows.filter((b) => nvIsOpen(b) && !!isoDay(b.etd) && isoDay(b.etd)! <= today && !has.made.has(b.id)).sort((a, b) => (isoDay(a.etd) ?? '').localeCompare(isoDay(b.etd) ?? '')) }), [has, rows, today])
}

function NvNotRaisedCard({ rows, today }: { rows: HomeNvBooking[] | undefined; today: string }) {
  const [all, setAll] = useState(false)
  return (
    <Card title={<span className="inline-flex items-center gap-2">NVOCC invoices not raised{!!rows?.length && <span className="rkc-pill rkc-pill-danger">{rows.length}</span>}</span>} right={<span className="text-xs text-text-muted">Due once sailed</span>}>
      <div className="rkc-pad" data-testid="nv-not-raised">
        {!rows ? <span className="shimmer block h-10 rounded-chip" aria-busy="true" /> : <><ul className="rkc-week-list !mt-0">{(all ? rows : rows.slice(0, 5)).map((b) => (
          <li key={b.id}><Link to={nvPath(b, 'invoicing')} className="rkc-week-row" style={{ gridTemplateColumns: '76px minmax(0, 1fr) auto' }}>
            <span className="rkc-week-when">ETD<br />{fmtDay(b.etd, true)}</span>
            <span className="min-w-0"><span className="rkc-week-title sm:truncate">{b.ref}{b.customer ? ` · ${b.customer}` : ''}</span><span className="rkc-action-sub sm:truncate">{[b.vessel || 'Vessel not set', `${portShown(b.pol) || 'POL'} to ${portShown(b.pod) || 'POD'}`].join(' · ')}</span></span>
            <span className="rkc-pill rkc-pill-danger">Sailed {plural(daysBetween(isoDay(b.etd)!, today), 'day')} ago</span>
          </Link></li>))}</ul><MoreRows n={rows.length} max={5} all={all} onToggle={() => setAll((v) => !v)} /></>}
      </div>
    </Card>
  )
}

export function useKlHomeParts(nv: KlNvoccHome, ff: { ffOk: boolean; loaded: boolean; liveB: OpsBooking[]; bookings: OpsBooking[] | undefined }, cards: HomeCards, simple: boolean, actions: ReactNode): KlHomeParts {
  // split by job, as at RKS: Chitra ("missing") documents, Dhananjay ("containers") boxes, Sudarshan ("freight") invoices; Admin everything
  const lane = { docs: cards.admin || cards.has('missing'), box: cards.admin || cards.has('containers'), money: cards.admin || cards.has('freight') }
  const today = nv.today, rows = nv.bookings?.rows
  const notRaised = useNvNotRaised(nv.nvRead && lane.money, rows, today)
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  const forMe = useApprovalsForMe()
  const [asked, setAsked] = useState(false)
  useEffect(() => { let live = true; void fetchApprovals().finally(() => { if (live) setAsked(true) }); return () => { live = false } }, [fetchApprovals])
  const important = useMemo(() => homeApprovals(forMe), [forMe])
  const bl = useKlBlPending()
  const [raw, setRaw] = useState<MnrBox[] | null | undefined>(undefined)
  useEffect(() => { let live = true; void readNvBoxes().then(({ data, error }) => { if (live) setRaw(error ? null : ((data as MnrBox[] | null) ?? [])) }, () => { if (live) setRaw(null) }); return () => { live = false } }, [])
  const boxes = useMemo(() => {
    if (!raw) return raw
    const l = raw.filter((b) => b.container_id && b.port_in_on), out = l.filter((b) => !b.empty_return_on), left = (b: MnrBox) => b.days_left
    return { inside: out.filter((b) => left(b) === null || left(b)! > 3).length, soon: out.filter((b) => left(b) !== null && left(b)! >= 0 && left(b)! <= 3).length, over: out.filter((b) => (left(b) ?? 0) < 0).length, back: l.length - out.length }
  }, [raw])

  const open = rows?.filter(nvIsOpen)
  const close = rows?.filter(nvToClose).length ?? 0
  const todo: TodoRow[] | undefined = !asked || (bl.count === undefined && !bl.error) || (nv.nvRead && !rows) || notRaised === undefined ? undefined : [
    ...(lane.docs && bl.count?.n ? [{ key: 'nvbl', title: 'NVOCC BL pending', sub: `${bl.count.export} export, ${bl.count.import} import`, count: bl.count.n, tone: bl.count.red ? 'danger' as const : 'warn' as const, to: '/nvocc?show=bl' }] : []),
    ...(lane.money && notRaised?.unpaid ? [{ key: 'nvunpaid', title: 'NVOCC invoices past due', sub: 'Issued and not paid', count: notRaised.unpaid, tone: 'danger' as const, to: '/accounts' }] : []),
    ...(lane.docs && nv.nvOk && close ? [{ key: 'nvclose', title: 'NVOCC empties back, to be closed', sub: 'Every empty is returned', count: close, tone: 'warn' as const, to: '/nvocc?show=toclose' }] : []),
    ...(cards.admin && important.length ? [{ key: 'appr', title: 'Requests waiting for you', sub: 'Important requests only', count: important.length, tone: 'accent' as const, to: '/approvals' }] : []),
    ...(lane.box && nv.fleetOk && nv.bc?.unknown ? [{ key: 'moves', title: 'Boxes with no move recorded', sub: 'Fleet', count: nv.bc.unknown, tone: 'warn' as const, to: '/fleet' }] : []),
  ]

  const showWeek = nv.nvRead && (nv.nvOk || cards.has('week') || lane.money || lane.box)
  const week = !showWeek ? { arriving: [], sailing: [], noEta: 0 } : !nv.arriving || !rows ? undefined : {
    arriving: nv.arriving.map((b) => ({ key: `nv-${b.id}`, iso: isoDay(b.eta) ?? today, title: b.ref, sub: `${b.customer || 'No customer'} · arrives ${portShown(b.pod) || 'POD'} from ${portShown(b.pol) || 'POL'}`, chip: <span className="rkc-pill rkc-pill-ok">{arrivalWords(b.eta, today)}</span>, to: nvPath(b) })),
    sailing: rows.filter((b) => nvSailing(b, today)).map((b) => ({ key: `nv-${b.id}`, iso: isoDay(b.etd) ?? today, title: b.ref, sub: `${b.customer || 'No customer'} · ${b.vessel || 'vessel not set'} sails ${portShown(b.pol) || 'POL'} to ${portShown(b.pod) || 'POD'}`, chip: <span className="rkc-pill">Sails</span>, to: nvPath(b) })),
    noEta: nv.nv?.etaMissing ?? 0,
  }

  // new bookings and TEU, this month beside the last one, NVOCC and freight together
  const ffMonth = useMonthFigures(ff.ffOk ? ff.bookings : undefined)
  const month = useMemo(() => {
    if ((nv.nvRead && !rows) || (ff.ffOk && (!ff.bookings || ffMonth === undefined))) return undefined
    const ym = today.slice(0, 7), d = new Date(`${ym}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1)
    const last = d.toISOString().slice(0, 7), a = nvMonth(rows ?? [], ym), b = nvMonth(rows ?? [], last), f = ff.ffOk ? ffMonth ?? monthFigures(ff.bookings!, new Map(), today).f : { n: 0, lastN: 0, teu: 0, lastTeu: 0 }
    return { n: a.n + f.n, lastN: b.n + f.lastN, teu: a.teu + f.teu, lastTeu: b.teu + f.lastTeu, word: new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(d).slice(0, 3), split: [nv.nvRead ? `${a.n} NVOCC` : '', ff.ffOk ? `${f.n} freight` : ''].filter(Boolean).join(' · ') }
  }, [rows, ff.ffOk, ff.bookings, ffMonth, nv.nvRead, today])
  const read = (!nv.nvRead || !!open) && (!ff.ffOk || ff.loaded)
  const hero = (ongoing: Report | null | undefined) => {
    const sailed = ongoing?.ships.filter((s) => s.stage === 'ongoing') ?? []
    return <HeroFigures testId="kl-home-figures" items={[
      simple && ongoing !== null ? { label: 'Ongoing, sailed', value: ongoing ? sailed.length : undefined, note: ongoing ? `${boxesOf(sailed)} containers on the way` : undefined, to: '/company?tab=ships&stage=ongoing' }
        : { label: 'Open bookings', value: read ? (open?.length ?? 0) + (ff.ffOk ? ff.liveB.length : 0) : undefined, note: read ? [nv.nvRead ? `${open?.length ?? 0} NVOCC` : '', ff.ffOk ? `${ff.liveB.length} freight` : ''].filter(Boolean).join(' · ') : undefined, to: nv.nvOk ? '/nvocc?show=open' : ff.ffOk ? '/freight?view=open' : undefined },
      { label: 'New bookings this month', value: month?.n, note: month ? (simple ? month.split : `${month.split} · ${month.lastN} in ${month.word}`) : undefined },
      { label: 'TEU this month', value: month?.teu, note: month ? `${month.lastTeu} in ${month.word}` : undefined },
      ...(nv.fleetOk ? [{ label: 'Own boxes available', value: nv.bc?.available, note: nv.bc ? `of ${nv.bc.total} · ${nv.bc.mnr} in repair` : undefined, to: '/fleet' }] : []),
    ]} />
  }

  const cut = nv.cutoffs?.alerts.length, steps = nv.counts.reduce((a, c) => a + c.n, 0)
  const alive = open?.filter((b) => !nvToClose(b))
  const meters = !alive ? undefined : [
    { key: 'eta', label: 'No ETA', n: alive.filter((b) => !isoDay(b.eta)).length, of: alive.length, to: nv.nvOk ? '/nvocc?show=noeta' : undefined, action: 'Fix' },
    { key: 'mbl', label: 'No MBL no.', n: alive.filter((b) => !b.mbl).length, of: alive.length, to: nv.nvOk ? '/nvocc?show=nombl' : undefined, action: 'Fix' },
    { key: 'vessel', label: 'No vessel or voyage', n: alive.filter((b) => !b.vessel).length, of: alive.length },
  ]
  return {
    hero, actions, todo, week, oldInvoices: notRaised?.old ?? 0, boxes, nvList: nv.nvOk, error: nv.bookings?.error ? `Could not read the NVOCC bookings: ${nv.bookings.error}` : '',
    due: [
      nv.nvRead && lane.money && notRaised !== null && { key: 'nvinv', n: notRaised?.rows.length, done: notRaised && !notRaised.rows.length ? { text: 'NVOCC invoices: all raised' } : null, node: <NvNotRaisedCard rows={notRaised?.rows} today={today} /> },
      nv.nvOk && lane.docs && !simple && { key: 'nvcut', n: cut, done: nv.cutoffs && !nv.cutoffs.error && !cut ? { text: 'SI, VGM and gate cut-offs: none in the next 3 days' } : null, node: <CutoffsCard h={nv} /> },
      nv.nvOk && lane.docs && !simple && !!nv.steps && !nv.steps.missing && { key: 'nvsteps', n: steps, done: !steps && !nv.steps.error ? { text: 'NVOCC steps: nothing waiting' } : null, node: <NvStepsCard h={nv} /> },
    ],
    containers: [nv.fleetOk && lane.box && { key: 'nvfleet', node: <FleetByPortCard h={nv} /> }],
    data: [nv.nvRead && lane.docs && !simple && { key: 'nvmissing', done: meters && meters.every((m) => !m.n) ? { text: 'Open NVOCC bookings: nothing missing' } : null, node: <Card title="Missing on open NVOCC bookings"><div data-testid="home-nv-missing" className="md:[&_.rkc-meters]:grid md:[&_.rkc-meters]:grid-cols-3 md:[&_.rkc-meters]:gap-x-8"><Meters rows={meters} /></div></Card> }],
  }
}
