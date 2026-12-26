import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronDown, Download, X } from 'lucide-react'
import { KL_FILTERS, klBookings, klLeftText, klMatches, type KlBooking, type KlBoxRow } from '../../lib/klBoxes'
import type { Tone } from '../../lib/rksMnr'
import { readKlBoxes } from '../../lib/klBoxesRead'
import { useBackState } from '../../lib/backState'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useAuthStore } from '../../store/useAuthStore'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { Bk, bkDate, todayIst } from '../rks-booking/ui'
import { MnrButton, MnrChip, MnrEmpty, MnrLegend, MnrLoading, MnrPanel, MnrSearch, MnrSelect, MnrTable } from '../rks-booking/mnrUi'
import { KlPill } from './KlPill'
import { UrgentCounts } from './UrgentCounts'
import { KlCloseList } from './KlCloseList'
import { useBoxesChanged } from './klBoxesChanged'

/**
 * MNR of Kinetic's own containers, on the RKS MNR screen (Siddharth, 26 Dec): the urgent counts first, then one row per open booking, most urgent first; the
 * bookings whose containers are all back sit folded at the foot, with what is still open on them. A row opens the booking's containers. The free days come
 * from the one clock of the database (kl_mnr_boxes, SQL 3565), the same as the detention board, the bell and the customer's portal. No amounts.
 */
const DOT: Record<Tone, string> = { red: 'bg-red-500', amber: 'bg-amber-400', green: 'bg-emerald-500', grey: 'bg-slate-400' }
type Dir = 'All' | 'Import' | 'Export'
const CLOCK = { p: 'Before gate-in', o: 'At the port after gate-in', t: 'At destination' } as const

export function KlNvoccMnr() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const admin = useIsAdminView()
  const [rows, setRows] = useState<KlBoxRow[] | null>(null)
  const [err, setErr] = useState('')
  const [dir, setDir] = useBackState<Dir>('kl-mnr.tab', 'All')
  const [filter, setFilter] = useBackState('kl-mnr.filter', KL_FILTERS.some((f) => f.id === params.get('nf')) ? params.get('nf') as string : 'all')
  const [cust, setCust] = useBackState('kl-mnr.cust', '')
  const [q, setQ] = useBackState('kl-mnr.q', '')
  const [backOpen, setBackOpen] = useBackState('kl-mnr.back-open', params.get('nf') === 'back')
  const [msg, setMsg] = useState('')
  const v = useBoxesChanged((s) => s.v)
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const logo = useCompanyBrand().logoUrl
  const load = useCallback(async () => { const r = await readKlBoxes(); if (r.error) setErr(r.error); else { setErr(''); setRows(r.rows) } }, [])
  useEffect(() => { void load() }, [load, v])

  const all = useMemo(() => (rows ? klBookings(rows) : []), [rows])
  const mine = useMemo(() => all.filter((b) => dir === 'All' || b.head.direction === dir), [all, dir])
  const live = useMemo(() => mine.filter((b) => !b.allBack), [mine])
  const counts = useMemo(() => Object.fromEntries(KL_FILTERS.map((f) => [f.id, live.filter(f.test).length])), [live])
  const customers = useMemo(() => [...new Set(live.map((b) => b.head.customer ?? '').filter(Boolean))].sort(), [live])
  const f = KL_FILTERS.find((x) => x.id === filter) ?? KL_FILTERS[0]
  const shown = live.filter((b) => f.test(b) && (!cust || b.head.customer === cust) && klMatches(b, q))
  const back = mine.filter((b) => b.allBack && (!cust || b.head.customer === cust) && klMatches(b, q))
  const open = (b: KlBooking) => navigate(`/mnr-tracking/nvocc/${b.id}`)
  const anyFilter = filter !== 'all' || !!cust || !!q || dir !== 'All'

  const excel = async () => {
    const d = (x: string | null | undefined) => (x ? bkDate(x, true) : '')
    const list = shown.flatMap((b) => (b.boxes.length ? b.boxes : [b.head]).map((r) => [b.head.direction, b.ref, b.route, b.head.customer ?? '', b.head.vessel ?? '', r.no ?? 'No containers added', r.size ?? '', b.head.stage, d(r.d.gate_out), d(r.d.gate_in), d(r.d.vessel_sailed),
      d(r.d.discharge ?? r.d.port_in), d(r.d.delivery), d(r.d.empty_return), r.last_day ? d(r.last_day) : '', r.back ? 'Back' : klLeftText(r.left), r.clock ? CLOCK[r.clock] : '', r.clock ? (r.box_free === null ? 'Not set' : String(r.box_free)) : '', r.free_src === 'form' ? 'No' : r.clock ? 'Yes' : '', d(r.line_last_day)]))
    setMsg(await downloadXlsx({ title: 'NVOCC containers', ...sheetBrand(companyName, logo), heading: ['NVOCC containers', `Date: ${bkDate(todayIst())}`], noGroups: true,
      cols: ['Type', 'Booking', 'Route', 'Customer', 'Vessel', 'Container', 'Size', 'Stage', 'Empty picked up', 'Gated in', 'Sailed', 'Discharged', 'Delivered', 'Empty back', 'Last free day', 'Left', 'What is counting', 'Free days', 'Free days checked', 'Line’s last day'].map((label) => ({ label, group: 'MNR' })), rows: list }, `NVOCC_containers_${todayIst()}.xlsx`))
  }

  if (err) return <p className="bk-note bk-note-danger" role="alert">{err}</p>
  return (
    <Bk className="space-y-4">
      <UrgentCounts testId="kl-mnr-urgent" active={filter} onPick={(id) => setFilter(filter === id ? 'all' : id)}
        items={KL_FILTERS.filter((x) => x.urgent).map((x) => ({ id: x.id, label: x.label, n: rows === null ? undefined : counts[x.id], hot: x.id === 'over' || x.id === 'check' }))} />
      <MnrPanel testId="kl-mnr" top={<>
        <div className="flex flex-wrap items-center gap-2">
          <MnrSearch className="min-w-[14rem] flex-1 md:max-w-md" placeholder="Booking, container, customer, HBL or MBL" value={q} onChange={setQ} />
          <MnrSelect label="Type" value={dir} onChange={(e) => setDir(e.target.value as Dir)}>{(['All', 'Import', 'Export'] as Dir[]).map((t) => <option key={t} value={t}>{t === 'All' ? 'Imports and exports' : `${t}s`}</option>)}</MnrSelect>
          <MnrSelect label="Customer" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">All</option>{customers.map((c) => <option key={c} value={c}>{c}</option>)}</MnrSelect>
          <MnrButton onClick={() => void excel()} disabled={!shown.length}><Download size={15} aria-hidden="true" /> Excel</MnrButton>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Quick filters">
          {KL_FILTERS.map((x) => (x.urgent
            ? filter === x.id && <button key={x.id} type="button" className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-accent bg-accent-tint px-3 text-[12.5px] font-semibold text-accent max-md:h-10" onClick={() => setFilter('all')} aria-label={`Clear ${x.label}`}>{x.label} {counts[x.id]}<X size={13} aria-hidden="true" /></button>
            : (x.id === 'all' || counts[x.id] > 0 || filter === x.id) && <MnrChip key={x.id} on={filter === x.id} onClick={() => setFilter(x.id)} label={x.label} count={rows === null ? undefined : counts[x.id]} />))}
        </div>
      </>} footer={<div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[12px] text-text-muted">
        <MnrLegend items={[[DOT.red, 'Past the free days'], [DOT.amber, '3 days or fewer left'], [DOT.green, 'More than 3 days'], [DOT.grey, 'Not counting']]} />
        <span role="status">{msg ? `${msg} · ` : ''}Showing {shown.length} of {live.length} open booking{live.length === 1 ? '' : 's'}, most urgent first</span></div>}>
        {rows === null ? <MnrLoading /> : !shown.length ? <MnrEmpty title={anyFilter ? 'No bookings match' : 'No open NVOCC booking has a container out'} hint={anyFilter ? 'Try another filter, or clear the search.' : undefined} /> : (
          <MnrTable minWidth="60rem">
            <thead><tr><th scope="col">Booking and route</th><th scope="col">Customer and vessel</th><th scope="col">Containers</th><th scope="col">Where it is</th><th scope="col">Last free day</th><th scope="col">Left</th></tr></thead>
            <tbody>{shown.map((b) => <Row key={b.id} b={b} onOpen={() => open(b)} />)}</tbody>
          </MnrTable>
        )}
        {back.length > 0 && filter === 'all' && (
          <div className="border-t border-border" data-testid="kl-all-back">
            <button type="button" className="flex min-h-[44px] w-full flex-wrap items-center gap-2 px-5 text-left text-[13px] font-semibold text-text hover:bg-surface-head/60" aria-expanded={backOpen || !!q.trim()} onClick={() => setBackOpen(!backOpen)}>
              <ChevronDown size={16} aria-hidden="true" className={`text-text-muted transition-transform ${backOpen || q.trim() ? 'rotate-180' : ''}`} />All empties back · {back.length} booking{back.length === 1 ? '' : 's'}
              <span className="font-normal text-text-muted">Only waiting to be closed</span>
            </button>
            {(backOpen || q.trim()) && (admin ? <KlCloseList only={new Set(back.map((b) => b.id))} />
              : <ul className="divide-y divide-border border-t border-border">{back.map((b) => (
                <li key={b.id}><button type="button" className="flex min-h-[44px] w-full flex-wrap items-center gap-x-4 gap-y-0.5 px-5 py-2.5 text-left text-[13px] hover:bg-surface-head/60" onClick={() => open(b)}>
                  <b className="font-semibold text-accent">{b.ref}</b><span className="text-text">{b.head.customer}</span><span className="text-text-muted">{b.sizes}{b.boxes.some((x) => x.back_on) ? ` · last one back ${bkDate(b.boxes.map((x) => x.back_on ?? '').sort().pop(), true)}` : ''}</span></button></li>))}</ul>)}
          </div>
        )}
      </MnrPanel>
    </Bk>
  )
}

function Row({ b, onOpen }: { b: KlBooking; onOpen: () => void }) {
  const h = b.head, w = b.worst
  const notes = [h.ask, b.missing.length ? `${b.missing.length} date${b.missing.length === 1 ? '' : 's'} missing: ${b.missing.slice(0, 2).join(', ')}${b.missing.length > 2 ? '…' : ''}` : '', b.holds.length ? 'Held by Customs' : '', b.noSlip.length ? `Gate slip missing on ${b.noSlip.length}` : ''].filter(Boolean)
  return (
    <tr className="cursor-pointer" onClick={onOpen}>
      <td><div className="flex items-start gap-2"><span aria-hidden="true" className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${DOT[b.notChecked && b.tone !== 'red' ? 'amber' : b.tone]}`} />
        <div className="min-w-0"><Link to={`/mnr-tracking/nvocc/${b.id}`} className="inline-flex min-h-6 items-center font-semibold text-accent hover:underline max-md:min-h-10" onClick={(e) => e.stopPropagation()}>{b.ref}</Link>
          <span className="ml-2 rounded-full bg-surface-head px-2 py-px text-[12px] font-medium text-text-2">{h.direction}</span>{h.held && <span className="ml-1.5 text-[12px] font-semibold text-warning">On hold</span>}
          <span className="block text-[12px] text-text-muted">{b.route}</span>
          {/* a phone shows this column first: what is urgent stands in it */}
          <span className="block space-y-1 md:hidden"><span className="block text-[12px] text-text">{h.customer}</span>{w && <KlPill tone={b.tone}>{klLeftText(w.left)}</KlPill>} {b.notChecked && <KlPill tone="amber">Check the free days</KlPill>}{notes[0] && <span className="block text-[12px] text-warning">{notes[0]}</span>}</span></div></div></td>
      <td><span className="block font-medium text-text">{h.customer || '—'}</span><span className="block text-[12px] text-text-muted">{h.vessel ?? 'No vessel'}</span></td>
      <td>{b.sizes || <span className="text-text-muted">None yet</span>}{b.back > 0 && <span className="block text-[12px] text-text-muted">{b.back} of {b.boxes.length} back</span>}</td>
      <td><span className="block text-text">{h.stage}</span>{notes.slice(0, 2).map((t) => <span key={t} className="block max-w-[17rem] text-[12px] text-warning">{t}</span>)}</td>
      <td>{w?.last_day ? <><span className="block">{bkDate(w.last_day)}</span><span className="block text-[12px] text-text-muted">{[w.no, w.clock && !b.imp ? CLOCK[w.clock] : ''].filter(Boolean).join(' · ')}</span></> : <span className="text-text-muted">—</span>}
        {b.notChecked && <KlPill tone="amber">Check the free days</KlPill>}
        {b.lineWorst && (b.lineWorst.line_left ?? 99) <= 3 && <span className="block text-[12px] text-text-muted">Line: {bkDate(b.lineWorst.line_last_day, true)}</span>}</td>
      <td>{w ? <KlPill tone={b.tone}>{klLeftText(w.left)}</KlPill> : <span className="text-text-muted">—</span>}</td>
    </tr>
  )
}
