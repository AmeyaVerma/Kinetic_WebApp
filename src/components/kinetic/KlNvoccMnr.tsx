import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import type { Booking } from '../../lib/types'
import { Bk, BkCard, bkDate, todayIst } from '../rks-booking/ui'
import { KlBoxDatesGrid, useKlLc } from './KlLifecycle'
import { dayOf, klBoxNos, klBoxSteps, type KlMark } from './klLifecycleSteps'
import { bookingTypeLabel } from '../../lib/bookingType'
import { portShown } from '../../lib/portDisplay'
import { useBackState } from '../../lib/backState'

type Tab = 'All' | 'Export' | 'Import'
const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000

interface Row {
  b: Booking; boxNos: string[]; stage: string; stageCount: string
  /** fewest free days left over the boxes whose clock is running (negative: over) */
  left: number | null; tillOn: string | null; done: boolean
}

/**
 * MNR tracking for Kinetic NVOCC bookings (Siddharth 18 Dec): one row per open booking, opened to its boxes. The box dates are the
 * booking's own (container_activity_marks): changing one here changes the booking's Lifecycle and Container info, and the other way
 * round. Dates go on one box or on the whole lot or chosen boxes. Free days: export from empty pickup to gate-in at port (origin
 * free days), import from discharge to empty return (destination free days), start day counted. No amounts.
 */
export function KlNvoccMnr() {
  const bookings = useDataStore((s) => s.bookings)
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  const [marks, setMarks] = useState<Map<string, KlMark[]> | null>(null)
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [alloc, setAlloc] = useState<Map<string, string[]>>(new Map())
  const [tab, setTab] = useBackState<Tab>('kl-mnr.tab', 'All')
  const [q, setQ] = useBackState('kl-mnr.q', '')
  const [openId, setOpenId] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  const today = todayIst()
  // a date saved in the open booking reloads the list
  const openBooking = bookings.find((b) => b.id === openId)
  const openLc = useKlLc(openBooking?.dbId)
  useEffect(() => { if (openLc.ready) setTick((n) => n + 1) }, [openLc.marks]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!bookings.length) fetchBookings() }, [bookings.length, fetchBookings])
  const nvocc = useMemo(() => bookings.filter((b) => b.module === 'nvocc' && !b.cancelled && !b.demo && b.dbId), [bookings])
  const ids = useMemo(() => nvocc.map((b) => b.dbId!), [nvocc])

  useEffect(() => {
    if (!ids.length) { setMarks(new Map()); return }
    let live = true
    void (async () => {
      const [m, c, bc] = await Promise.all([
        supabase.from('container_activity_marks').select('booking_id, key, container_no, completed_at, marked_by').in('booking_id', ids),
        supabase.from('booking_milestones').select('booking_id, completed_at').eq('key', 'lc_close').in('booking_id', ids),
        supabase.from('booking_containers').select('booking_id, container_id, released_at').in('booking_id', ids),
      ])
      if (!live) return
      if (m.error) { setErr(m.error.message); return }
      const mm = new Map<string, KlMark[]>()
      for (const r of (m.data ?? []) as { booking_id: string; key: string; container_no: string; completed_at: string | null; marked_by: string | null }[]) {
        const list = mm.get(r.booking_id) ?? []
        list.push({ key: r.key, containerNo: r.container_no.trim().toUpperCase(), completedAt: r.completed_at, markedBy: r.marked_by })
        mm.set(r.booking_id, list)
      }
      setClosed(new Set(((c.data ?? []) as { booking_id: string; completed_at: string | null }[]).filter((r) => r.completed_at).map((r) => r.booking_id)))
      const rows = ((bc.data ?? []) as { booking_id: string; container_id: string; released_at: string | null }[]).filter((r) => !r.released_at)
      const cids = [...new Set(rows.map((r) => r.container_id))]
      const cs = cids.length ? await supabase.from('containers').select('id, container_no').in('id', cids) : { data: [] }
      const no = new Map(((cs.data ?? []) as { id: string; container_no: string }[]).map((r) => [r.id, r.container_no]))
      const am = new Map<string, string[]>()
      for (const r of rows) { const n = no.get(r.container_id); if (n) am.set(r.booking_id, [...(am.get(r.booking_id) ?? []), n]) }
      if (!live) return
      setAlloc(am); setMarks(mm)
    })()
    return () => { live = false }
  }, [ids, tick])

  const rows: Row[] = useMemo(() => {
    if (!marks) return []
    return nvocc.filter((b) => !closed.has(b.dbId!)).map((b) => {
      const ms = marks.get(b.dbId!) ?? []
      const boxNos = klBoxNos(b, alloc.get(b.dbId!) ?? [])
      const steps = klBoxSteps(b.direction, b.vesselLegs?.length ?? 1)
      const d = (key: string, no: string) => dayOf(ms.find((m) => m.key === key && m.containerNo === no)?.completedAt ?? null)
      // furthest step any box has reached
      let stage = 'Not started', stageCount = ''
      for (let i = steps.length - 1; i >= 0; i--) {
        const n = boxNos.filter((no) => d(steps[i].key, no)).length
        if (n) { stage = steps[i].short ?? steps[i].name; stageCount = `${n} of ${boxNos.length}`; break }
      }
      const exp = b.direction !== 'Import'
      const [from, to, free] = exp ? ['gate_out', 'gate_in', b.freeDaysOrigin] : ['discharge', 'empty_return', b.freeDaysDest]
      let left: number | null = null, tillOn: string | null = null
      for (const no of boxNos) {
        const s = d(from, no); if (!s || d(to, no)) continue
        const used = dayNum(today) - dayNum(s) + 1
        const l = (free ?? 0) - used
        if (left === null || l < left) { left = l; tillOn = new Date((dayNum(s) + (free ?? 0) - 1) * 86400000).toISOString().slice(0, 10) }
      }
      const done = boxNos.length > 0 && boxNos.every((no) => d('empty_return', no))
      return { b, boxNos, stage, stageCount, left, tillOn, done }
    }).filter((r) => !r.done)
      .sort((a, z) => (a.left ?? 9999) - (z.left ?? 9999))
  }, [nvocc, marks, alloc, closed, today])

  const norm = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/\s+/g, '')
  const shown = rows.filter((r) => (tab === 'All' || r.b.direction === tab) && (!q || [r.b.bookingRef, r.b.id, r.b.hblNo, r.b.mblNo, r.b.bookingPartyName, ...r.boxNos].some((v) => norm(v).includes(norm(q)))))
  const n = (t: Tab) => rows.filter((r) => t === 'All' || r.b.direction === t).length

  return (
    <Bk>
      <BkCard title="NVOCC bookings" tag={<span className="bk-caption">{shown.length} open</span>}>
        <p className="bk-caption mb-3">Open a booking to change its box dates, on one box or on the whole lot. They are the booking's own dates, so its Lifecycle and Container info show the same.</p>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {(['All', 'Export', 'Import'] as Tab[]).map((t) => (
            <button key={t} type="button" className={`bk-btn bk-btn-sm ${tab === t ? 'bk-btn-primary' : 'bk-btn-ghost'}`} onClick={() => setTab(t)}>{t} ({n(t)})</button>
          ))}
          <input className="bk-input ml-auto max-w-[280px]" placeholder="Booking, container, HBL, MBL or party" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </div>
        {err && <p className="bk-note bk-note-danger">{err}</p>}
        {!marks ? <p className="bk-muted text-[13px]">Loading…</p> : shown.length === 0 ? <p className="bk-muted text-[13px]">No open NVOCC bookings{q ? ' match the search' : ''}.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="bk-muted text-left">
                  <th className="px-2 py-1.5" />
                  <th className="px-2 py-1.5 font-semibold">Booking</th>
                  <th className="px-2 py-1.5 font-semibold">Type</th>
                  <th className="px-2 py-1.5 font-semibold">Party</th>
                  <th className="px-2 py-1.5 font-semibold">Route</th>
                  <th className="px-2 py-1.5 font-semibold">Boxes</th>
                  <th className="px-2 py-1.5 font-semibold">Where</th>
                  <th className="px-2 py-1.5 font-semibold">Free days till</th>
                  <th className="px-2 py-1.5 font-semibold">Left</th>
                </tr>
              </thead>
              <tbody className="bk-divide">
                {shown.map((r) => {
                  const open = openId === r.b.id
                  const tone = r.left === null ? 'bk-muted' : r.left < 0 ? 'bk-danger font-semibold' : r.left <= 3 ? 'bk-warning font-semibold' : ''
                  return [
                    <tr key={r.b.id} className="cursor-pointer hover:bg-surface-2/60" onClick={() => setOpenId(open ? null : r.b.id)}>
                      <td className="px-2 py-2">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</td>
                      <td className="bk-mono px-2 py-2 font-semibold"><Link to={`/nvocc/${r.b.id}?tab=lifecycle`} className="bk-link" onClick={(e) => e.stopPropagation()}>{r.b.bookingRef}</Link></td>
                      <td className="px-2 py-2">{bookingTypeLabel(r.b)}</td>
                      <td className="px-2 py-2">{r.b.bookingPartyName || '—'}</td>
                      <td className="px-2 py-2">{portShown(r.b.pol)} → {portShown(r.b.finalPlaceOfDischarge || r.b.pod)}</td>
                      <td className="px-2 py-2">{r.boxNos.length || 'None yet'}</td>
                      <td className="px-2 py-2">{r.stage}{r.stageCount ? ` · ${r.stageCount}` : ''}</td>
                      <td className="bk-mono px-2 py-2">{r.tillOn ? bkDate(r.tillOn, true) : '—'}</td>
                      <td className={`bk-mono px-2 py-2 ${tone}`}>{r.left === null ? '—' : r.left < 0 ? `${-r.left} over` : `${r.left} left`}</td>
                    </tr>,
                    open && (
                      <tr key={`${r.b.id}-open`}><td colSpan={9} className="px-2 pb-4 pt-1"><KlBoxDatesGrid booking={r.b} allocated={alloc.get(r.b.dbId!) ?? []} /></td></tr>
                    ),
                  ]
                })}
              </tbody>
            </table>
          </div>
        )}
      </BkCard>
    </Bk>
  )
}
