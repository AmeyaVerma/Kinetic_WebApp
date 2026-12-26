import { useViewCount } from '../list/SaveView'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useOpsRole } from './role'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { DataTable, type Column } from '../ui/DataTable'
import { Card, OpsPage, Stat, Tabs } from './ui'
import { loadFreeDays, readAll, type FreeRow } from './data'
import { addDays, fmtDay, fmtDayTime, plural, todayIso, usd } from './format'
import { useChangeClass } from '../ui/motionKit'
import { useBackState } from '../../lib/backState'

/** RKS motion 61: the days-left figure pops once when it moves into a new band (fine, 3 days or fewer, over). */
function LeftBand({ band, className, children }: { band: string; className: string; children: ReactNode }) {
  const pop = useChangeClass(band, 'm-pop', 320)
  return <span className={`inline-block ${className} ${pop}`}>{children}</span>
}

/**
 * 06 Free days (T2). Per container: free days, the actual last free date, days left, and the latest Chase or Plan on it.
 * Exposure (the expected detention, in USD) is read and shown only for Admin and Accounts; staff read the money-free list (0611) and
 * see "Picked up today" in its place.
 */

type View = 'ending' | 'over' | 'running' | 'returned'
interface Act { action: 'chase' | 'plan'; planned_on: string | null; by_name: string | null; at: string }
const keyOf = (ff: string, c: string) => `${ff}|${c.trim().toUpperCase()}`

export function OpsFreeDays() {
  const navigate = useNavigate()
  // Admin and Accounts only (the same rule as database file 0614); see ./role.ts
  const { money } = useOpsRole()
  const [sp] = useSearchParams()
  const [view, setView] = useBackState<View>('t2-freedays.view', sp.get('view') === 'over' ? 'over' : sp.get('max') ? 'ending' : 'running') // final decisions (Home): the Containers under detention tile opens the Over list
  const [q, setQ] = useBackState('t2-freedays.q', '')

  const [rows, setRows] = useState<FreeRow[] | undefined>(undefined)
  const [picked, setPicked] = useState<Map<string, string>>(new Map())
  const [acts, setActs] = useState<Map<string, Act>>(new Map())
  const [actsReady, setActsReady] = useState(true)
  const [err, setErr] = useState('')
  const seq = useRef(0)
  const load = useCallback(async () => {
    // only the newest load may fill the list, so rows read for an earlier role never land after a later one (W2)
    const my = ++seq.current
    const f = await loadFreeDays(money)
    if (my !== seq.current) return
    if (f.error) { setErr(f.error); setRows([]); return }
    const ids = [...new Set(f.rows.map((r) => r.ffId))]
    const pk = new Map<string, string>()
    const ac = new Map<string, Act>()
    let actsOk = true
    for (let i = 0; i < ids.length; i += 300) {
      const part = ids.slice(i, i + 300)
      const [c, a] = await Promise.all([
        readAll((from, to) => supabase.from('ff_containers').select('ff_shipment_id, container_no, picked_up_on').in('ff_shipment_id', part).not('picked_up_on', 'is', null).order('id').range(from, to)),
        readAll((from, to) => supabase.from('ff_free_day_actions').select('ff_shipment_id, container_no, action, planned_on, by_name, at').in('ff_shipment_id', part).order('at', { ascending: false }).order('id').range(from, to)),
      ])
      for (const r of (c.data as { ff_shipment_id: string; container_no: string | null; picked_up_on: string }[] | null) ?? []) if (r.container_no) pk.set(keyOf(r.ff_shipment_id, r.container_no), r.picked_up_on)
      if (a.error) actsOk = false
      for (const r of (a.data as unknown as (Act & { ff_shipment_id: string; container_no: string })[] | null) ?? []) {
        const k = keyOf(r.ff_shipment_id, r.container_no)
        if (!ac.has(k)) ac.set(k, r)
      }
    }
    if (my !== seq.current) return
    setPicked(pk); setActs(ac); setActsReady(actsOk); setErr('')
    setRows(f.rows.filter((r) => r.risk !== 'Not started').map((r) => (money ? r : { ...r, exposure: null, currency: null })))
  }, [money])
  useEffect(() => { void load() }, [load])

  const today = todayIso()
  const weekAgo = addDays(today, -6)
  const running = (r: FreeRow) => !r.returned
  const ending = (r: FreeRow) => running(r) && !!r.ends && r.ends >= today && r.ends <= addDays(today, 3)
  const over = (r: FreeRow) => running(r) && r.over > 0
  const returned = (r: FreeRow) => !!r.returned && r.returned >= weekAgo && r.returned <= today
  const test: Record<View, (r: FreeRow) => boolean> = { ending, over, running, returned }
  const all = rows ?? []
  const counts = useMemo(() => ({
    ending: all.filter(ending).length, over: all.filter(over).length, running: all.filter(running).length, returned: all.filter(returned).length,
    exposure: money ? all.filter((r) => over(r) && (r.currency ?? 'USD') === 'USD').reduce((a, r) => a + (r.exposure ?? 0), 0) : 0,
    pickedToday: [...picked.values()].filter((d) => d === today).length,
  }), [rows, picked, money]) // eslint-disable-line react-hooks/exhaustive-deps
  const list = useMemo(() => {
    const t = q.trim().toUpperCase()
    return all.filter((r) => test[view](r) && (!t || [r.ref, r.container, r.customer, r.line, r.cfs].some((v) => v.toUpperCase().includes(t))))
      .sort((a, b) => (a.left ?? 9999) - (b.left ?? 9999))
  }, [rows, view, q]) // eslint-disable-line react-hooks/exhaustive-deps
  useViewCount(list.length)

  // Chase and Plan
  const [planFor, setPlanFor] = useState<FreeRow | null>(null)
  const [planDate, setPlanDate] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const act = async (r: FreeRow, action: 'chase' | 'plan', plannedOn?: string) => {
    if (!actsReady) { setMsg('Chase and Plan are not switched on yet.'); return }
    setBusy(true)
    const { error } = await supabase.rpc('rks_free_day_action', { p_ff: r.ffId, p_container: r.container, p_action: action, p_planned_on: plannedOn ?? null, p_note: note || null })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg(action === 'chase' ? `Marked ${r.container} as chased.` : `Planned ${r.container} for ${fmtDay(plannedOn)}.`)
    setPlanFor(null); setPlanDate(''); setNote('')
    await load()
  }

  const leftCell = (r: FreeRow) => {
    if (r.returned) return <span className="ops-success">Returned {fmtDay(r.returned, true)}</span>
    if (r.over > 0) return <LeftBand band="over" className="ops-danger">{plural(r.over, 'day')} over</LeftBand>
    if (r.left == null) return '—'
    return <LeftBand band={r.left <= 3 ? 'warn' : 'ok'} className={r.left <= 3 ? 'ops-warn' : ''}>{plural(r.left, 'day')}</LeftBand>
  }
  const lastAct = (r: FreeRow) => {
    const a = acts.get(keyOf(r.ffId, r.container))
    if (!a) return null
    return <span className="ops-cap block">{a.action === 'chase' ? `Chased ${fmtDayTime(a.at)}` : `Planned for ${fmtDay(a.planned_on, true)}`}{a.by_name ? `, ${a.by_name}` : ''}</span>
  }
  const columns: Column<FreeRow>[] = [
    { key: 'container', header: 'Container', mono: true, render: (r) => <><span className="block font-medium">{r.container || '—'}</span><span className="ops-cap block">{r.size}</span></> },
    { key: 'booking', header: 'Booking no.', mono: true, render: (r) => <button type="button" className="ops-link" onClick={(e) => { e.stopPropagation(); navigate(`/freight/${r.ffId}`) }}>{r.ref}</button> },
    { key: 'customer', header: 'Customer', render: (r) => <>{r.customer || '—'}<span className="ops-cap block">{r.line}</span></> },
    { key: 'cfs', optional: true, header: 'Terminal or CFS', render: (r) => r.cfs || '—' },
    { key: 'discharged', optional: true, header: 'Discharged', render: (r) => fmtDay(r.discharged, true) },
    { key: 'free', optional: true, header: 'Free days', align: 'n', render: (r) => (r.freeDays == null ? '—' : r.freeDays) },
    { key: 'ends', optional: true, header: 'Ends', render: (r) => fmtDay(r.ends, true) },
    { key: 'left', header: 'Days left', render: leftCell },
    money
      ? { key: 'exposure', header: 'Exposure (Admin and Accounts)', align: 'n', mono: true, render: (r) => (r.over > 0 && r.exposure != null ? <span className="ops-danger">{r.currency && r.currency !== 'USD' ? `${r.currency} ${Math.round(r.exposure)}` : usd(r.exposure)}</span> : '—') }
      : { key: 'picked', header: 'Picked up', render: (r) => { const d = picked.get(keyOf(r.ffId, r.container)); return d ? fmtDay(d, true) : '—' } },
    { key: 'action', header: 'Action', width: '13rem', render: (r) => r.returned ? lastAct(r) : <>
      <span className="flex gap-1.5">
        <button type="button" className="ops-btn ops-btn-sm" disabled={busy} onClick={(e) => { e.stopPropagation(); void act(r, 'chase') }}>Chase</button>
        <button type="button" className="ops-btn ops-btn-sm" disabled={busy} onClick={(e) => { e.stopPropagation(); setPlanFor(r); setPlanDate(r.ends ?? today) }}>Plan</button>
      </span>{lastAct(r)}</> },
  ]

  return (
    <OpsPage title="Free days" sub="Every import container from discharge to empty return, the closest to detention first."
      actions={<input className="ops-input w-56" placeholder="Search container, booking, customer" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />}>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Stat label="Ending in 3 days" value={rows ? counts.ending : undefined} tone={counts.ending ? 'warn' : undefined} note="Containers, not yet returned" onClick={() => setView('ending')} />
        <Stat label="In detention" value={rows ? counts.over : undefined} tone={counts.over ? 'danger' : undefined} note="Past the last free day" onClick={() => setView('over')} />
        {money
          ? <Stat label="Detention exposure" value={rows ? usd(counts.exposure) : undefined} tone={counts.exposure ? 'danger' : undefined} note="Expected, at the line's rates" adminOnly onClick={() => setView('over')} />
          : <Stat label="Picked up today" value={rows ? counts.pickedToday : undefined} note="Containers" onClick={() => setView('running')} />}
        <Stat label="Returned this week" value={rows ? counts.returned : undefined} tone="accent" note="Empty returned in the last 7 days" onClick={() => setView('returned')} />
      </div>
      <Tabs tabs={[
        { id: 'ending' as View, label: 'Ending in 3 days', n: rows ? counts.ending : undefined },
        { id: 'over' as View, label: 'In detention', n: rows ? counts.over : undefined },
        { id: 'running' as View, label: 'All running', n: rows ? counts.running : undefined },
        { id: 'returned' as View, label: 'Returned this week', n: rows ? counts.returned : undefined },
      ]} value={view} onChange={setView} />
      {err && <p className="ops-err">{err}</p>}
      {msg && <p className="ops-note">{msg}</p>}
      <Card>
        <DataTable<FreeRow> screen="t2-free-days" columnsChooser loading={!rows} rows={list} rowKey={(r) => `${r.ffId}|${r.container}`} columns={columns}
          empty={{ title: view === 'ending' ? 'No container ends its free days in the next 3 days' : view === 'over' ? 'No container is in detention' : 'No containers here' }} />
      </Card>

      <Modal open={!!planFor} onClose={() => setPlanFor(null)} title={planFor ? `Plan ${planFor.container}` : 'Plan'}
        subtitle={planFor ? `${planFor.ref} · last free day ${fmtDay(planFor.ends)}` : undefined}
        footer={<>
          <button type="button" className="ops-btn" onClick={() => setPlanFor(null)}>Cancel</button>
          <button type="button" className="ops-btn ops-btn-primary" disabled={!planDate || busy} onClick={() => planFor && void act(planFor, 'plan', planDate)}>Save plan</button>
        </>}>
        <div className="space-y-3">
          <label className="ops-cap block">Pickup or empty return planned on*
            <DateInput value={planDate} onChange={setPlanDate} className="mt-1 w-full" aria-label="Planned date" /></label>
          {planFor && planDate && planFor.ends && planDate > planFor.ends && <p className="ops-warn text-[12px]">That date is after the last free day. Detention starts on {fmtDay(addDays(planFor.ends, 1))}.</p>}
          <label className="ops-cap block">Note for the team
            <textarea className="ops-input mt-1 w-full" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        </div>
      </Modal>
    </OpsPage>
  )
}
