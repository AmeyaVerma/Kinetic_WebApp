import { supabase } from '../../../lib/supabaseClient'
import { useAuthStore } from '../../../store/useAuthStore'
import { readAll } from '../../../components/ops/data'
import { isMissing } from '../KlState'
import { daysInState, lastMoveGroup, loadFleet, type KlBox } from '../klFleet'
import { boxTurnsAndIdle, type BoxMove, type BoxTurn, type IdleSpell } from './klReports'

/**
 * 18 Dec reports (box turn time, idle box days): every recorded box move the app already keeps, read once.
 * - The container dates on NVOCC bookings (container_activity_marks, the Container info tab and MNR tracking): an export box goes
 *   out at the POL on its first date (empty pick-up, else stuffing, gate-in or loading); an import box's first date at origin
 *   (stuffing, loading or sailing; the empty pick-up there is not recorded); either comes back on "Empty returned" at the POD.
 * - The fleet moves (container_events): empty picked up from the depot, empty returned to the depot, at the port the move names.
 *   Those made from a typed date (source 'system') are left out: the date is counted above already.
 * No money column is read. Test, cancelled and voided bookings are left out.
 */
export interface BoxMovesLoad {
  turns: BoxTurn[]
  idle: IdleSpell[]
  /** boxes empty today (available or in M&R): days sat so far and the port they are at */
  idleNow: { containerNo: string; port: string | null; days: number }[]
  marksRead: number
  eventsRead: number
  eventsMissing: boolean
  error: string | null
}

const EXPORT_START = ['gate_out', 'stuffing_done', 'gate_in', 'vessel_load', 'vessel_sailed']
const IMPORT_START = ['stuffing_done', 'vessel_load', 'vessel_sailed']
const norm = (no: string | null | undefined) => String(no ?? '').replace(/\s+/g, '').toUpperCase()
const istDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso))

export async function loadBoxMoves(): Promise<BoxMovesLoad> {
  const company = useAuthStore.getState().activeCompanyId
  const fleet = await loadFleet()
  if (fleet.error) return { turns: [], idle: [], idleNow: [], marksRead: 0, eventsRead: 0, eventsMissing: false, error: fleet.error }
  const byId = new Map(fleet.boxes.map((b) => [b.id, b]))

  let bq = supabase.from('bookings').select('id, direction, pol, pod, cancelled, voided').eq('module', 'nvocc').eq('is_test', false).limit(5000)
  if (company) bq = bq.eq('tenant_id', company)
  const bk = await bq
  if (bk.error) return { turns: [], idle: [], idleNow: [], marksRead: 0, eventsRead: 0, eventsMissing: false, error: bk.error.message }
  const bookings = new Map(((bk.data ?? []) as { id: string; direction: string | null; pol: string | null; pod: string | null; cancelled: boolean | null; voided: boolean | null }[])
    .filter((b) => !b.cancelled && !b.voided).map((b) => [b.id, b]))

  const moves: BoxMove[] = []
  // booking container dates
  type Mark = { booking_id: string; key: string; container_no: string; completed_at: string | null }
  const marks: Mark[] = []
  const ids = [...bookings.keys()]
  const keys = [...new Set([...EXPORT_START, ...IMPORT_START, 'empty_return'])]
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const r = await readAll<Mark>((from, to) => supabase.from('container_activity_marks').select('booking_id, key, container_no, completed_at')
      .in('booking_id', chunk).in('key', keys).not('completed_at', 'is', null).order('booking_id').range(from, to))
    if (r.error) return { turns: [], idle: [], idleNow: [], marksRead: 0, eventsRead: 0, eventsMissing: false, error: r.error.message }
    marks.push(...r.data)
  }
  const perBox = new Map<string, Mark[]>()
  for (const m of marks) {
    const k = `${m.booking_id}|${norm(m.container_no)}`
    const a = perBox.get(k) ?? []
    a.push(m)
    perBox.set(k, a)
  }
  for (const [k, list] of perBox) {
    const [bid, no] = k.split('|')
    const b = bookings.get(bid)
    if (!b || !no) continue
    const startKeys = b.direction === 'Import' ? IMPORT_START : EXPORT_START
    const starts = list.filter((m) => startKeys.includes(m.key) && m.completed_at).map((m) => istDay(m.completed_at!)).sort()
    if (starts.length) moves.push({ containerNo: no, day: starts[0], kind: 'out', port: b.pol ?? '' })
    const back = list.find((m) => m.key === 'empty_return' && m.completed_at)
    if (back) moves.push({ containerNo: no, day: istDay(back.completed_at!), kind: 'back', port: b.pod ?? '' })
  }

  // fleet moves (left out quietly when the table is not there)
  type Ev = { container_id: string; event: string; event_at: string; port: string | null }
  const ev = await readAll<Ev>((from, to) => supabase.from('container_events').select('container_id, event, event_at, port')
    .in('event', ['gate_out_depot', 'gate_in_depot']).is('cancelled_at', null).neq('source', 'system').order('event_at').range(from, to))
  const eventsMissing = !!ev.error && isMissing(ev.error as { code?: string; message?: string })
  let eventsRead = 0
  if (!ev.error) for (const e of ev.data) {
    const box = byId.get(e.container_id)
    if (!box || !e.event_at) continue
    eventsRead++
    moves.push({ containerNo: norm(box.containerNo), day: istDay(e.event_at), kind: e.event === 'gate_out_depot' ? 'out' : 'back', port: e.port ?? box.port ?? '' })
  }

  const { turns, idle, lastBack } = boxTurnsAndIdle(moves)
  const now = Date.now()
  const todayN = Math.floor(Date.parse(`${istDay(new Date(now).toISOString())}T00:00:00Z`) / 86_400_000)
  const idleNow = fleet.boxes.filter((b: KlBox) => { const g = lastMoveGroup(b); return g === 'Available' || g === 'M&R' }).flatMap((b) => {
    const lb = lastBack.get(norm(b.containerNo))
    const days = lb ? todayN - Math.floor(Date.parse(`${lb.day}T00:00:00Z`) / 86_400_000) : daysInState(b, now)
    return days === null || days < 0 ? [] : [{ containerNo: b.containerNo, port: lb?.port ?? b.port, days }]
  })
  return { turns, idle, idleNow, marksRead: marks.length, eventsRead, eventsMissing, error: ev.error && !eventsMissing ? ev.error.message : null }
}
