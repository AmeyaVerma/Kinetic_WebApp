import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { MiniShip } from '../ff/ShipLine'
import { Card, Chip, OpsPage, Pager, Skel, SkelRows, Tabs } from './ui'
import { chipOf, isLive, isMine, loadBookings, loadPortCodes, loadSteps, loadTicks, notUpdated7, progressOf, type OpsBooking, type Step } from './data'
import { fmtDay, fmtDayTime, plural } from './format'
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
const PER_PAGE = 25

export function OpsTracker() {
  const navigate = useNavigate()
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const isAdmin = String(viewAs ?? user?.role ?? '') === 'admin'
  const [params] = useSearchParams()
  const [view, setView] = useState<View>((VIEWS.find((v) => v.id === params.get('view'))?.id) ?? 'live')
  const [mineOnly, setMineOnly] = useState(!isAdmin)
  const [q, setQ] = useState('')

  const [rows, setRows] = useState<OpsBooking[] | undefined>(undefined)
  const [steps, setSteps] = useState<Step[]>([])
  const [codes, setCodes] = useState<Map<string, string>>(new Map())
  const [ticks, setTicks] = useState<Map<string, Set<string>> | undefined>(undefined)
  const [err, setErr] = useState('')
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
  const list = useMemo(() => {
    const t = q.trim().toLowerCase()
    return scoped.filter((b) => inView(b, view) && (!t || [b.ref, b.customer, b.vessel, b.pol, b.pod, ...b.containerNos].some((x) => x.toLowerCase().includes(t))))
      // the oldest update first: what has waited longest is on top
      .sort((a, b) => String(a.lastAt ?? a.created).localeCompare(String(b.lastAt ?? b.created)))
  }, [scoped, view, q]) // eslint-disable-line react-hooks/exhaustive-deps
  const [page, setPage] = useState(0)
  useEffect(() => { setPage(0) }, [view, mineOnly, q])
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE))
  const pageRows = list.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE)
  const code = (id: string | null) => (id ? codes.get(id) ?? '' : '')

  return (
    <OpsPage title="Tracker" sub={rows ? `${plural(counts.get('live') ?? 0, 'live booking')}${mineOnly ? ', yours' : ''}` : <Skel w={140} h={12} />}
      actions={<>
        <input className="ops-input w-56" placeholder="Search booking, customer, container" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        <label className="ops-check"><input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} />Only mine</label>
      </>}>
      <Tabs tabs={VIEWS.map((v) => ({ id: v.id, label: v.label, n: rows ? counts.get(v.id) : undefined }))} value={view} onChange={setView} />
      {err && <p className="ops-err">{err}</p>}
      <Card>
        <div className="overflow-x-auto">
          <table className="ops-table w-full">
            <thead><tr><th>Booking</th><th>Route</th><th>Vessel and ETA</th><th>Current step</th><th>Next step</th><th>Last updated</th></tr></thead>
            {!rows ? <SkelRows cols={6} /> : (
              <tbody>
                {pageRows.length === 0 && <tr><td colSpan={6} className="ops-muted py-10 text-center">{mineOnly ? 'None of your bookings is in this view.' : 'No bookings in this view.'}</td></tr>}
                {pageRows.map((b) => {
                  const pr = progressOf(b, steps, ticks ?? null)
                  const chip = chipOf(b)
                  const stale = notUpdated7(b)
                  return (
                    <tr key={b.id} className="cursor-pointer" onClick={() => { pushRecent({ id: b.id, ref: b.ref, customer: b.customer }); navigate(`/freight/${b.id}`) }}>
                      <td title={b.containerNos.length ? `Containers: ${b.containerNos.join(', ')}` : undefined}>
                        <span className="mono block font-medium">{b.ref}</span>
                        <span className="ops-cap block max-w-[200px] truncate">{b.customer || '—'}</span>
                      </td>
                      <td>
                        <span className="block">{b.pol || '—'} <span className="ops-cap">to</span> {b.pod || '—'}</span>
                        <span className="ops-cap mono block">{[code(b.polId), code(b.podId)].filter(Boolean).join(' → ')}{b.type ? ` · ${b.type}` : ''}</span>
                      </td>
                      <td>
                        <span className="block max-w-[200px] truncate">{b.vessel ? `${b.vessel}${b.voyage ? ` ${b.voyage}` : ''}` : '—'}</span>
                        <span className="ops-cap block">ETA {fmtDay(b.eta, true)}</span>
                      </td>
                      <td className="max-w-[260px]">
                        <span className="mono ops-cap block">{pr.of ? `${pr.at} of ${pr.of}` : '—'}</span>
                        <span className="block whitespace-normal">{b.onHold ? <Chip kind="hold" title={`On hold: ${b.holdReason || 'no reason given'}`}>{chip.label}</Chip> : pr.current?.name ?? (b.stage || 'Not started')}</span>
                        {pr.of > 0 && <MiniShip done={pr.at} total={pr.of} hold={b.onHold} late={stale} />}
                      </td>
                      <td className="max-w-[240px] whitespace-normal">{pr.next?.name ?? (pr.of && pr.at >= pr.of ? 'All steps done' : '—')}</td>
                      <td>
                        <span className={`block ${stale ? 'ops-warn' : ''}`}>{b.lastAt ? fmtDayTime(b.lastAt) : `Made ${fmtDay(b.created, true)}`}</span>
                        {b.lastBy && <span className="ops-cap block">{b.lastBy}</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            )}
          </table>
        </div>
        {rows && <Pager page={page} pages={pages} total={list.length} onPage={setPage} />}
      </Card>
    </OpsPage>
  )
}
