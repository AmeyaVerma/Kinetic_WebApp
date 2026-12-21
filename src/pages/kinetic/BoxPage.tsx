import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { AdminOnlyTag, useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useKlMoney } from '../../lib/klMoney'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { DEFAULT_TARIFFS, dndAmount, equipmentClass, boxClock, displayContainerNo, normaliseContainerNo, FLEET_STATUS_LABEL } from '../../lib/klDomain'
import { loadEvents, loadFleet, type KlBox, type KlEvent, GROUP_CHIP } from './klFleet'
import { eventLabel } from './klMoveLabels'
import { NotSwitchedOn, isMissing } from './KlState'
import { supabase } from '../../lib/supabaseClient'
import { RecordMoveForm } from './RecordMoveForm'
import { ageYears, builtText, GRADE_COLOR, GRADE_LABEL } from './klFleetHealth'
import { GateEirCard } from './GateEirCard'

/** K09 Container detail: the box, its full event history and how long it has been out. Money only for Admin. */
const OUT_STATES = new Set(['empty_out', 'full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out'])

export function BoxPage() {
  const { containerNo = '' } = useParams()
  const no = normaliseContainerNo(decodeURIComponent(containerNo))
  const admin = useIsAdminView()
  const { can } = useAccess()
  const money = useKlMoney()
  const mayMove = admin || can('kl.equipment.use')
  // 21 Dec: gate EIRs are added by Admin, M&R or whoever records box moves (the database checks the same)
  const mayEir = mayMove || can('mnr.jobs.use') || can('mnr.fleet.use')
  const [box, setBox] = useState<KlBox | null | undefined>(undefined)
  const [live, setLive] = useState(true)
  const [ev, setEv] = useState<{ events: KlEvent[]; missing: boolean; error: string | null } | null>(null)
  const [open, setOpen] = useState(false)
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    let alive = true
    void loadFleet({ containerNo: no }).then(async (r) => {
      if (!alive) return
      const b = r.boxes[0] ?? null
      setBox(b); setLive(r.live)
      setEv(b ? await loadEvents({ containerId: b.id, limit: 500 }) : { events: [], missing: false, error: null })
    })
    return () => { alive = false }
  }, [no, tick])

  // Detention preview: from the last empty pick-up while the box is still out (the DB clock in 1005 is the source of truth).
  const clock = useMemo(() => {
    if (!box || !ev || !box.fleetStatus || !OUT_STATES.has(box.fleetStatus)) return null
    const start = ev.events.find((e) => !e.cancelledAt && e.event === 'gate_out_depot')
    if (!start) return null
    const s = start.eventAt.slice(0, 10)
    const today = new Date().toISOString().slice(0, 10)
    const t = DEFAULT_TARIFFS[equipmentClass(box.type)]
    const free = box.freeDays || t.freeDays
    const c = boxClock(s, today, free)
    const size: '20' | '40' = String(box.size ?? '').startsWith('2') ? '20' : '40'
    return { ...c, start: s, currency: t.currency, amount: dndAmount(t, size, s, s, today, free) }
  }, [box, ev])

  // P4: the real clock from 1005 for the box's current booking (CRO, booking, waiver and customer free days). Falls back to the preview.
  const [dbClock, setDbClock] = useState<{ start: string; end: string | null; daysUsed: number; freeDays: number; chargeableDays: number; amount: number | null; currency: string } | null>(null)
  useEffect(() => {
    let alive = true
    setDbClock(null)
    if (!box?.bookingId) return
    const bookingId = box.bookingId; const boxId = box.id
    void (async () => {
      const { data, error } = await supabase.rpc('kl_box_clock', { p_booking: bookingId })
      if (!alive || error || isMissing(error)) return
      const r = ((data ?? []) as { container_id: string; clock_start: string | null; clock_end: string | null; days_used: number; free_days: number; chargeable_days: number }[]).find((x) => x.container_id === boxId)
      if (!r?.clock_start) return
      let amount: number | null = null
      if (money.seesAmounts) {
        const a = await supabase.rpc('kl_dnd_amount', { p_booking: bookingId, p_container: boxId, p_from: r.clock_start, p_to: r.clock_end ?? new Date().toISOString().slice(0, 10) })
        amount = a.error ? null : Number(a.data ?? 0)
      }
      if (alive) setDbClock({ start: r.clock_start, end: r.clock_end, daysUsed: r.days_used, freeDays: r.free_days, chargeableDays: r.chargeable_days, amount, currency: 'USD' })
    })()
    return () => { alive = false }
  }, [box?.bookingId, box?.id, money.seesAmounts])

  if (box === undefined) return <div className="p-6 text-fs-body text-text-muted">Loading…</div>
  if (box === null) return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title={displayContainerNo(no)} subtitle="Box history" />
      <Card className="p-5 text-fs-body text-text-2">No box with this number in this company's fleet. <Link className="text-accent underline" to="/fleet">Back to Fleet</Link></Card>
    </div>
  )

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title={displayContainerNo(box.containerNo)} subtitle={`${box.sizeGroup} · ${box.owner ?? 'Owner not set'}`}
        actions={<div className="flex gap-2">
          {admin && <Link to={`/master/containers/fleet/${encodeURIComponent(box.containerNo)}`} className="rounded-btn border border-border px-3 py-2 text-fs-body text-text-2 hover:bg-surface-head">Edit box details</Link>}
          <Link to="/fleet" className="rounded-btn border border-border px-3 py-2 text-fs-body text-text-2 hover:bg-surface-head">Fleet</Link>
          {mayMove && live && <Button onClick={() => setOpen(true)}>Record move</Button>}
        </div>} />
      {!live && <NotSwitchedOn what="Box history and moves" file="1002_kl_fleet_status_events.sql" />}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Box details" />
          <dl className="grid grid-cols-2 gap-x-3 gap-y-2 px-5 pb-5 text-fs-body">
            <dt className="text-text-muted">State</dt><dd><Chip variant={GROUP_CHIP[box.group]}>{box.fleetStatus ? FLEET_STATUS_LABEL[box.fleetStatus] : 'Not known'}</Chip></dd>
            <dt className="text-text-muted">Where</dt><dd className="text-text">{[box.depot, box.port].filter(Boolean).join(', ') || '—'}</dd>
            <dt className="text-text-muted">Booking</dt><dd className="text-text">{box.bookingRef ?? '—'}</dd>
            <dt className="text-text-muted">Tare / max gross</dt><dd className="text-text">{box.tare ?? '—'} / {box.maxGross ?? '—'} kg</dd>
            <dt className="text-text-muted">Grade</dt><dd className="text-text">{box.grade
              ? <span className="inline-flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: GRADE_COLOR[box.grade] }} />{GRADE_LABEL[box.grade]}</span>
              : '—'}</dd>
            <dt className="text-text-muted">Built</dt><dd className="text-text">{builtText(box) ?? '—'}{ageYears(box) !== null ? ` · ${ageYears(box)} years old` : ''}</dd>
            {box.conditionNote && (<><dt className="text-text-muted">Condition</dt><dd><Chip variant="customs">{box.conditionNote}</Chip></dd></>)}
            <dt className="text-text-muted">CSC due</dt><dd className="text-text">{box.cscExpiry ? fmtDate(box.cscExpiry) : '—'}</dd>
            <dt className="text-text-muted">Free days</dt><dd className="text-text">{box.freeDays || '—'}</dd>
          </dl>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Event history" />
          {ev?.missing ? <p className="px-5 pb-5 text-fs-body text-text-muted">History starts once moves are switched on.</p>
            : ev?.error ? <p className="px-5 pb-5 text-fs-body text-chip-hold-fg">{ev.error}</p>
            : !ev?.events.length ? <p className="px-5 pb-5 text-fs-body text-text-muted">No moves recorded yet.</p>
            : <div className="overflow-x-auto"><table className="w-full text-fs-body">
                <thead className="bg-surface-head text-left text-fs-caption uppercase text-text-muted"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Event</th><th className="px-4 py-2">Where</th><th className="px-4 py-2">Ref</th></tr></thead>
                <tbody>{ev.events.map((e) => (
                  <tr key={e.id} className={`border-t border-border ${e.cancelledAt ? 'text-text-muted line-through' : 'text-text'}`}>
                    <td className="whitespace-nowrap px-4 py-2">{fmtDateTime(e.eventAt)}</td>
                    <td className="px-4 py-2">{eventLabel(e.event)}{e.cancelledAt ? ` (cancelled${e.cancelReason ? `: ${e.cancelReason}` : ''})` : ''}</td>
                    <td className="px-4 py-2">{e.port ?? '—'}</td>
                    <td className="px-4 py-2 text-text-2">{e.note ?? e.source}</td>
                  </tr>))}</tbody></table></div>}
        </Card>
      </div>
      <GateEirCard box={box} mayWrite={mayEir} onChanged={reload} />
      {dbClock && (
        <Card>
          <CardHeader title="Detention so far" action={<Link to="/dnd" className="text-fs-body text-accent hover:underline">Free days &amp; D&amp;D</Link>} />
          <div className="grid grid-cols-2 gap-3 px-5 pb-5 text-fs-body sm:grid-cols-4">
            <div><div className="text-fs-caption text-text-muted">Clock started</div><div className="text-text">{fmtDate(dbClock.start)}{dbClock.end ? ` to ${fmtDate(dbClock.end)}` : ''}</div></div>
            <div><div className="text-fs-caption text-text-muted">Days used / free</div><div className="text-text">{dbClock.daysUsed} / {dbClock.freeDays}</div></div>
            <div><div className="text-fs-caption text-text-muted">Chargeable days</div><div className={dbClock.chargeableDays ? 'font-medium text-chip-hold-fg' : 'text-text'}>{dbClock.chargeableDays}</div></div>
            {money.seesAmounts && dbClock.amount !== null && <div><div className="text-fs-caption text-text-muted">Accrued</div><div className="text-text">{dbClock.currency} {dbClock.amount.toLocaleString('en-IN')}</div></div>}
          </div>
        </Card>
      )}
      {!dbClock && clock && (
        <Card>
          <CardHeader title="Detention so far" />
          <div className="grid grid-cols-2 gap-3 px-5 pb-5 text-fs-body sm:grid-cols-4">
            <div><div className="text-fs-caption text-text-muted">Out since</div><div className="text-text">{fmtDate(clock.start)}</div></div>
            <div><div className="text-fs-caption text-text-muted">Days used / free</div><div className="text-text">{clock.daysUsed} / {clock.freeDays}</div></div>
            <div><div className="text-fs-caption text-text-muted">Chargeable days</div><div className={clock.chargeableDays ? 'font-medium text-chip-hold-fg' : 'text-text'}>{clock.chargeableDays}</div></div>
            {money.seesAmounts && <div><div className="text-fs-caption text-text-muted">Preview at default tariff</div><div className="text-text">{clock.currency} {clock.amount.toLocaleString('en-IN')}</div></div>}
          </div>
          <p className="px-5 pb-4 text-fs-caption text-text-muted">A preview from the default tariff. The D&amp;D page works out the bill from the customer's own free days.</p>
        </Card>
      )}
      {money.seesProfit && (
        <Card>
          <CardHeader title="This box this year" tag={<AdminOnlyTag />} />
          <p className="px-5 pb-5 text-fs-body text-text-2">Earnings, per diem and repair cost for this box will show here once invoices, M&amp;R and hire costs are linked to it.</p>
        </Card>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Record a move" subtitle={displayContainerNo(box.containerNo)}>
        <RecordMoveForm admin={admin} initialNo={box.containerNo} onSaved={() => { setOpen(false); reload() }} />
      </Modal>
    </div>
  )
}
