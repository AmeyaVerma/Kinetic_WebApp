import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useCurrentUser } from '../../store/useAuthStore'
import { useOpsRole } from './role'
import { useAccess } from '../../lib/access'
import { MiniShip } from '../ff/ShipLine'
import { Card, Chip, OpsPage, Skel, Tabs } from './ui'
import { DataTable, type Column } from '../ui/DataTable'
import { chipOf, isLive, isMine, loadBookings, loadPortCodes, loadSteps, loadTicks, notUpdated7, progressOf, type OpsBooking, type Step, type TickMap, visibleSteps, portCode } from './data'
import { fmtDay, fmtDayTime, plural } from './format'
import { lateText, nextActionText, stepCount } from '../../lib/stepProgress'
import { pushRecent } from './recent'

/**
 * 05 Tracker (T2). A list of live bookings with where each stands in its own lifecycle: "n of 27" for an import, "n of 25" for an export
 * (the totals come from that booking's own step list, so they follow T4's lists once reseeded). Next step = the first unticked step of
 * that list. Staff start on their own bookings. The lifecycle ship under the step is the existing one, unchanged.
 */

type View = 'live' | 'imports' | 'exports' | 'stale' | 'hold'
const VIEWS: { id: View; label: string }[] = [
  { id: 'live', label: 'All live' }, { id: 'imports', label: 'Imports' }, { id: 'exports', label: 'Exports' },
  { id: 'stale', label: 'Not updated in 7 days' }, { id: 'hold', label: 'On hold' },
]

export function OpsTracker() {
  const navigate = useNavigate()
  const user = useCurrentUser()
  const { admin: isAdmin } = useOpsRole()
  const [params] = useSearchParams()
  const [view, setView] = useState<View>((VIEWS.find((v) => v.id === params.get('view'))?.id) ?? 'live')
  const [mineOnly, setMineOnly] = useState(!isAdmin)
  const [q, setQ] = useState('')

  const [rows, setRows] = useState<OpsBooking[] | undefined>(undefined)
  const [steps, setSteps] = useState<Step[]>([])
  const [codes, setCodes] = useState<Map<string, string>>(new Map())
  const [ticks, setTicks] = useState<TickMap | undefined>(undefined)
  const [err, setErr] = useState('')
  // 59: same step list as the booking page (invoicing steps only for those who may see them), so the counts agree
  const access = useAccess()
  const seeInvoiceSteps = access.can('rb.lifecycle.invoice_steps.view')
  const shownSteps = useMemo(() => visibleSteps(steps, seeInvoiceSteps), [steps, seeInvoiceSteps])
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const [b, s, c] = await Promise.all([loadBookings(), loadSteps(), loadPortCodes()])
        const liveRows = b.filter((x) => isLive(x) || (x.onHold && !x.closed))
        const t = await loadTicks(liveRows.map((x) => x.id))
        if (!live) return
        setSteps(s); setCodes(c); setTicks(t); setRows(liveRows)
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : String(e)) }
    })()
    return () => { live = false }
  }, [])

  const me = { id: user?.id, name: user?.name }
  const inView = (b: OpsBooking, v: View) => {
    switch (v) {
      case 'live': return isLive(b)
      case 'imports': return isLive(b) && b.type === 'Import'
      case 'exports': return isLive(b) && b.type === 'Export'
      case 'stale': return notUpdated7(b)
      case 'hold': return b.onHold
    }
  }
  const scoped = useMemo(() => (rows ?? []).filter((b) => !mineOnly || isMine(b, me)), [rows, mineOnly, me.id, me.name]) // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => new Map(VIEWS.map((v) => [v.id, scoped.filter((b) => inView(b, v.id)).length])), [scoped]) // eslint-disable-line react-hooks/exhaustive-deps
  // Siddharth 90: search also finds the line's and the agent's booking numbers, like the Bookings list
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return scoped.filter((b) => inView(b, view) && (!t || [b.ref, b.theirRef, b.customer, b.vessel, b.pol, b.pod, ...b.containerNos].some((x) => x.toLowerCase().includes(t))))
      // the oldest update first: what has waited longest is on top
      .sort((a, b) => String(a.lastAt ?? a.created).localeCompare(String(b.lastAt ?? b.created)))
  }, [scoped, view, q]) // eslint-disable-line react-hooks/exhaustive-deps

  // Siddharth 92: full dd/mm/yyyy dates with their names (POD ETA, Created) and "Step n of N", the same words as the booking page
  const columns: Column<OpsBooking>[] = [
    // Siddharth 91: every column but Next step sorts from its header (arrow shows the direction); the list starts oldest update first
    { key: 'booking', header: 'Booking no. and customer', sortValue: (b) => b.ref, render: (b) => <span title={b.containerNos.length ? `Containers: ${b.containerNos.join(', ')}` : undefined}>
      <span className="mono block font-medium">{b.ref}</span><span className="ops-cap block">{b.customer || '—'}</span></span> },
    { key: 'route', header: 'Route', sortValue: (b) => `${b.pol} ${b.pod}`, render: (b) => <>
      <span className="block">{b.pol || '—'} <span className="ops-cap">to</span> {b.pod || '—'}</span>
      <span className="ops-cap mono block">{[portCode(codes, b.polId, b.pol), portCode(codes, b.podId, b.pod)].filter(Boolean).join(' → ')}{b.type ? ` · ${b.type}` : ''}</span></> },
    { key: 'vessel', optional: true, header: 'Vessel and ETA', sortValue: (b) => b.eta, render: (b) => <>
      <span className="block">{b.vessel ? `${b.vessel}${b.voyage ? ` ${b.voyage}` : ''}` : '—'}</span>
      <span className="ops-cap block">{b.eta ? `POD ETA ${fmtDay(b.eta)}` : 'POD ETA not set'}</span></> },
    { key: 'step', header: 'Current step', width: '16rem', sortValue: (b) => { const pr = progressOf(b, shownSteps, ticks ?? null); return pr.of ? pr.at / pr.of : null }, render: (b) => { const pr = progressOf(b, shownSteps, ticks ?? null); return <>
      <span className="mono ops-cap block">{pr.of ? stepCount(pr.at, pr.of) : '—'}</span>
      <span className="block">{b.onHold ? <Chip kind="hold" title={`On hold: ${b.holdReason || 'no reason given'}`}>{chipOf(b).label}</Chip> : pr.currentName ?? 'Not started'}</span>
      {b.engine && !b.onHold && <span className="ops-cap block">Stage: {b.engine.status}{b.engine.byDate ? ' (by ETD date)' : ''}</span>}
      {pr.of > 0 && <MiniShip done={pr.at} total={pr.of} hold={b.onHold} late={notUpdated7(b)} />}
      {notUpdated7(b) && !b.onHold && <span className="ops-cap ops-warn block">{lateText(pr.nextName)}</span>}</> } },
    { key: 'next', header: 'Next step', width: '14rem', render: (b) => <>{nextActionText(progressOf(b, shownSteps, ticks ?? null))}</> },
    { key: 'updated', optional: true, header: 'Last updated', sortValue: (b) => String(b.lastAt ?? b.created), render: (b) => <>
      <span className={`block ${notUpdated7(b) ? 'ops-warn' : ''}`}>{b.lastAt ? fmtDayTime(b.lastAt) : `Created ${fmtDay(b.created)}`}</span>
      {b.lastBy && <span className="ops-cap block">{b.lastBy}</span>}</> },
  ]

  return (
    <OpsPage title="Tracker" sub={rows ? `${plural(counts.get('live') ?? 0, 'live booking')}${mineOnly ? ', yours' : ''}` : <Skel w={140} h={12} />}
      actions={<>
        <input className="ops-input w-72 max-w-full" placeholder="Search booking no., customer, container, line or agent booking no." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <label className="ops-check"><input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />Only mine</label>
      </>}>
      <Tabs tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, n: rows ? counts.get(v.id) : undefined }))} value={view} onChange={setView} />
      {err && <p className="ops-err">{err}</p>}
      <Card>
        <DataTable<OpsBooking> columnsChooser
          screen="t2-tracker"
          loading={!rows}
          rows={list}
          rowKey={(b) => b.id}
          onRowClick={(b) => { pushRecent({ id: b.id, ref: b.ref, customer: b.customer }); navigate(`/freight/${b.id}`) }}
          columns={columns}
          initialSort={{ key: 'updated', dir: 'asc' }}
          empty={{ title: mineOnly ? 'None of your bookings is in this view' : 'No bookings in this view', hint: mineOnly ? 'Untick Only mine to see every booking.' : undefined }}
        />
      </Card>
    </OpsPage>
  )
}
