import { supabase } from '../../../lib/supabaseClient'
import { useAuthStore } from '../../../store/useAuthStore'
import { readAll } from '../../../components/ops/data'
import { teuOfType } from '../../../components/reports/ops/teu'
import { loadEnquiries, loadCapacity } from '../../../lib/enquiries'
import { isMissing } from '../KlState'
import { lastMoveGroup, loadFleet } from '../klFleet'
import { loadBoxMoves } from '../reports/klBoxMoves'
import { loadDndBoard, type DndRow } from '../klDnd'
import type { SBooking, SBox, SCharge, SEnquiry, SMark, STurn } from './klStrategy'

/**
 * One read of everything the Kinetic strategy screens use (19 Dec). Kinetic NVOCC bookings only (the bookings table, the active
 * company); test, cancelled and voided bookings are left out. Money is read only when `admin` is true, and the database refuses it to
 * anyone else anyway (booking_charges and invoices are Admin only, enquiries and capacity too). No sales owner is read.
 */
export interface StrategyLoad {
  bookings: SBooking[]
  marks: SMark[]
  /** BL ticks on the bookings (booking_milestones): draft sent or received, and HBL released or issued */
  ticks: { bookingId: string; key: string; day: string }[]
  turns: STurn[]
  idleNow: { containerNo: string; port: string | null; days: number }[]
  boxes: SBox[]
  agents: { id: string; name: string; ports: string[]; country: string | null }[]
  enquiries: SEnquiry[]
  capacity: Map<string, number | null>
  laneCapacity: LaneCap[]
  dnd: DndRow[]
  dndBilled: { bookingId: string; amount: number; currency: string; status: string; invoiced: boolean }[]
  waivedDays: Map<string, number>
  mnr: { containerNo: string; bookingId: string | null; stage: string; recovered: boolean; chargeTo: string | null }[]
  charges: SCharge[]
  invoices: { bookingId: string; invoiceDate: string | null; paidAt: string | null; total: number; partyId: string | null }[]
  settlements: { agentId: string; month: string; paidOn: string | null; status: string; paid: number | null }[]
  agreements: { agentId: string; basis: string | null; value: number | null; currency: string | null; status: string | null }[]
  /** empty repositioning moves (kl_empty_moves), boxes per move */
  emptyMoves: { from: string; to: string; boxes: number; status: string }[]
  idleLimit: { boxes: number; days: number }
  /** the eight new fields are on the database (SQL 1950) */
  fieldsOn: boolean
  errors: string[]
}
export interface LaneCap { id: string; partyId: string; direction: string | null; pol: string | null; pod: string | null; boxesPerMonth: number | null; currentForwarder: string | null; line: string | null; note: string | null }

const BASE = 'id, booking_ref, direction, cross_trade, booking_date, booking_party_id, booking_party_name, pol, pod, etd, eta, canvassed_by_agent_id, origin_agent_id, pod_agent_id, created_at, container_qty, container_type, container_details, container_nos, free_days_dest, shipping_line, cancelled, voided, is_test'
const NEW = ', business_type, nominated_by_agent_id, request_sent_at, confirmed_at, booking_copy_sent_at'
export const BL_TICKS = ['lc_hbl_draft_sent', 'lc_hbl_draft_origin', 'lc_hbl_released', 'lc_hbl_issued']
const KEYS = ['gate_out', 'gate_in', 'vessel_sailed', 'discharge', 'empty_return']
const istDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso))
const s = (v: unknown) => (v == null ? '' : String(v))
const n = (v: unknown) => (v == null || v === '' ? null : Number(v))

export function toSBooking(r: Record<string, unknown>): SBooking {
  const details = Array.isArray(r.container_details) ? (r.container_details as { containerType?: string }[]) : []
  const nos = Array.isArray(r.container_nos) ? (r.container_nos as string[]).map((x) => s(x).replace(/\s+/g, '').toUpperCase()).filter(Boolean) : []
  const qty = Number(r.container_qty) || details.length || nos.length || 0
  const types = details.map((d) => s(d?.containerType)).filter(Boolean)
  const teu = types.length ? types.reduce((t, x) => t + (teuOfType(x) || 1), 0) * (qty / types.length) : qty * (teuOfType(s(r.container_type)) || 1)
  return {
    id: s(r.id), ref: s(r.booking_ref), direction: s(r.direction) || 'Export', crossTrade: !!r.cross_trade,
    bookingDate: r.booking_date ? s(r.booking_date).slice(0, 10) : null,
    partyId: r.booking_party_id ? s(r.booking_party_id) : null, partyName: s(r.booking_party_name).trim(),
    pol: s(r.pol), pod: s(r.pod), etd: r.etd ? istDay(s(r.etd)) : null, eta: r.eta ? istDay(s(r.eta)) : null,
    canvassAgentId: r.canvassed_by_agent_id ? s(r.canvassed_by_agent_id) : null,
    originAgentId: r.origin_agent_id ? s(r.origin_agent_id) : null, podAgentId: r.pod_agent_id ? s(r.pod_agent_id) : null,
    businessType: (r.business_type as SBooking['businessType']) ?? null, nominatedById: r.nominated_by_agent_id ? s(r.nominated_by_agent_id) : null,
    requestSentAt: r.request_sent_at ? s(r.request_sent_at) : null, confirmedAt: r.confirmed_at ? s(r.confirmed_at) : null,
    copySentAt: r.booking_copy_sent_at ? s(r.booking_copy_sent_at) : null, createdAt: r.created_at ? s(r.created_at) : null,
    boxes: qty, teu: Math.round(teu * 10) / 10, freeDaysDest: n(r.free_days_dest), line: r.shipping_line ? s(r.shipping_line) : null, boxNos: nos,
  }
}

export async function loadStrategy(opts: { admin: boolean; withDnd?: boolean }): Promise<StrategyLoad> {
  const company = useAuthStore.getState().activeCompanyId
  const errors: string[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scoped = (q: any) => (company ? q.eq('tenant_id', company) : q)

  // bookings (with the 1950 fields when they are there)
  let fieldsOn = true
  const read = (cols: string) => readAll<Record<string, unknown>>((from, to) => scoped(supabase.from('bookings').select(cols).eq('module', 'nvocc')).order('booking_ref').range(from, to))
  let bk = await read(BASE + NEW)
  if (bk.error && isMissing(bk.error as { message: string })) { fieldsOn = false; bk = await read(BASE) }
  if (bk.error) errors.push(`Bookings: ${bk.error.message}`)
  const bookings = bk.data.filter((r) => !r.cancelled && !r.voided && !r.is_test).map(toSBooking)
  const ids = bookings.map((b) => b.id)

  const marks: SMark[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const r = await readAll<{ booking_id: string; key: string; container_no: string; completed_at: string | null; created_at: string | null; marked_by: string | null }>((from, to) =>
      supabase.from('container_activity_marks').select('booking_id, key, container_no, completed_at, created_at, marked_by').in('booking_id', ids.slice(i, i + 200)).in('key', KEYS).not('completed_at', 'is', null).order('booking_id').range(from, to))
    if (r.error) { errors.push(`Box dates: ${r.error.message}`); break }
    marks.push(...r.data.map((m) => ({ bookingId: m.booking_id, key: m.key, containerNo: s(m.container_no).replace(/\s+/g, '').toUpperCase(), day: istDay(m.completed_at!), enteredAt: m.created_at, by: m.marked_by })))
  }

  const ticks: StrategyLoad['ticks'] = []
  for (let i = 0; i < ids.length; i += 200) {
    const r = await readAll<{ booking_id: string; key: string; completed_at: string | null }>((from, to) =>
      supabase.from('booking_milestones').select('booking_id, key, completed_at').in('booking_id', ids.slice(i, i + 200)).in('key', BL_TICKS).not('completed_at', 'is', null).range(from, to))
    if (r.error) { errors.push(`BL steps: ${r.error.message}`); break }
    ticks.push(...r.data.map((t) => ({ bookingId: t.booking_id, key: t.key, day: istDay(t.completed_at!) })))
  }

  const [moves, fleet, ag, setting] = await Promise.all([
    loadBoxMoves(),
    loadFleet(),
    scoped(supabase.from('agents').select('id, name, ports_covered, country')).limit(2000),
    supabase.from('kl_settings').select('value').eq('key', 'strategy_idle_alert').maybeSingle(),
  ])
  if (moves.error) errors.push(`Box moves: ${moves.error}`)
  if (fleet.error) errors.push(`Fleet: ${fleet.error}`)
  const boxes: SBox[] = fleet.boxes.map((b) => ({
    containerNo: b.containerNo, port: b.port, depot: b.depot, group: lastMoveGroup(b), grade: b.grade ?? null,
    lastMoveDay: (b.lastEventAt ?? b.lastActivity) ? istDay(String(b.lastEventAt ?? b.lastActivity)) : null, onBooking: !!b.bookingId,
  }))
  const agents = ((ag.data ?? []) as { id: string; name: string; ports_covered: string[] | null; country: string | null }[]).map((a) => ({ id: a.id, name: a.name, ports: a.ports_covered ?? [], country: a.country }))
  const v = (setting.data?.value ?? {}) as { boxes?: number; days?: number }
  const idleLimit = { boxes: Number(v.boxes) > 0 ? Number(v.boxes) : 20, days: Number(v.days) > 0 ? Number(v.days) : 15 }

  let dnd: DndRow[] = []
  if (opts.withDnd !== false) {
    const d = await loadDndBoard(true)
    if (d.error) errors.push(`Free days: ${d.error}`)
    dnd = d.rows
  }
  const [bill, waive, est] = await Promise.all([
    ids.length ? readAll<{ booking_id: string; amount: number | null; currency: string | null; status: string | null; invoice_id: string | null }>((from, to) => supabase.from('dnd_billing').select('booking_id, amount, currency, status, invoice_id').in('booking_id', ids.slice(0, 1000)).range(from, to)) : Promise.resolve({ data: [], error: null }),
    ids.length ? readAll<{ booking_id: string; days: number | null }>((from, to) => supabase.from('dnd_waivers').select('booking_id, days').in('booking_id', ids.slice(0, 1000)).range(from, to)) : Promise.resolve({ data: [], error: null }),
    readAll<{ container_id: string; returned_on_booking_id: string | null; stage: string | null; recovery_invoice_id: string | null; charge_to: string | null }>((from, to) => scoped(supabase.from('mnr_estimates').select('container_id, returned_on_booking_id, stage, recovery_invoice_id, charge_to')).range(from, to)),
  ])
  const em = await readAll<{ id: string; from_port: string; to_port: string; status: string | null; kl_empty_move_boxes: { count: number }[] | null }>((from, to) =>
    scoped(supabase.from('kl_empty_moves').select('id, from_port, to_port, status, kl_empty_move_boxes(count)')).range(from, to))
  const emptyMoves = em.data.filter((x) => x.status !== 'cancelled').map((x) => ({ from: x.from_port, to: x.to_port, boxes: Number(x.kl_empty_move_boxes?.[0]?.count) || 0, status: x.status ?? '' }))
  const byBoxId = new Map(fleet.boxes.map((b) => [b.id, b.containerNo]))
  const waivedDays = new Map<string, number>()
  for (const w of waive.data) waivedDays.set(w.booking_id, (waivedDays.get(w.booking_id) ?? 0) + (Number(w.days) || 0))

  let enquiries: SEnquiry[] = []
  let capacity = new Map<string, number | null>()
  let laneCapacity: LaneCap[] = []
  let charges: SCharge[] = []
  let invoices: StrategyLoad['invoices'] = []
  let settlements: StrategyLoad['settlements'] = []
  let agreements: StrategyLoad['agreements'] = []
  if (opts.admin) {
    try {
      enquiries = (await loadEnquiries()).map((e) => {
        const x = e as typeof e & { source?: string | null; received_at?: string | null; lost_to?: string | null; quote_version?: number | null }
        return {
          id: e.id, date: e.enquiry_date, receivedAt: x.received_at ?? null, status: e.status, customerId: e.customer_party_id, customer: e.customer_name,
          pol: e.pol ?? '', pod: e.pod ?? '', agentId: e.agent_id, agent: e.agent_name ?? '', boxes: e.containers.reduce((t, c) => t + c.n, 0),
          lossReason: e.loss_reason, lostTo: x.lost_to ?? null, quoted: e.quoted_rate, wanted: e.wanted_rate, source: x.source ?? null,
          quoteVersion: Number(x.quote_version) || 1, bookingId: e.booking_id,
        }
      })
    } catch (e) { errors.push(`Enquiries: ${e instanceof Error ? e.message : 'not read'}`) }
    try { capacity = await loadCapacity() } catch (e) { errors.push(`Capacity: ${e instanceof Error ? e.message : 'not read'}`) }
    laneCapacity = await loadLaneCapacity().catch(() => [])
    const ch = ids.length ? await readAll<{ booking_id: string; type: string; amount: number | null; currency: string | null }>((from, to) => supabase.from('booking_charges').select('booking_id, type, amount, currency').in('booking_id', ids.slice(0, 1000)).range(from, to)) : { data: [], error: null }
    if (ch.error) errors.push(`Rates: ${ch.error.message}`)
    charges = ch.data.map((c) => ({ bookingId: c.booking_id, type: c.type, amount: Number(c.amount) || 0, currency: c.currency ?? '' }))
    const inv = ids.length ? await readAll<{ booking_id: string; invoice_date: string | null; paid_at: string | null; total_inr: number | null; party_id: string | null; status: string | null; deleted_at: string | null }>((from, to) =>
      supabase.from('invoices').select('booking_id, invoice_date, paid_at, total_inr, party_id, status, deleted_at').in('booking_id', ids.slice(0, 1000)).range(from, to)) : { data: [], error: null }
    if (inv.error) errors.push(`Invoices: ${inv.error.message}`)
    invoices = inv.data.filter((i) => !i.deleted_at && i.status !== 'Cancelled').map((i) => ({ bookingId: i.booking_id, invoiceDate: i.invoice_date, paidAt: i.paid_at, total: Number(i.total_inr) || 0, partyId: i.party_id }))
    const st = await readAll<{ agent_id: string; month: string; paid_on: string | null; status: string | null; paid_amount: number | null }>((from, to) => scoped(supabase.from('kl_settlements').select('agent_id, month, paid_on, status, paid_amount')).range(from, to))
    settlements = st.data.map((x) => ({ agentId: x.agent_id, month: x.month, paidOn: x.paid_on, status: x.status ?? '', paid: x.paid_amount }))
    const agr = await readAll<{ agent_id: string; commission_basis: string | null; commission_value: number | null; currency: string | null; status: string | null }>((from, to) => scoped(supabase.from('kl_agency_agreements').select('agent_id, commission_basis, commission_value, currency, status')).range(from, to))
    agreements = agr.data.map((x) => ({ agentId: x.agent_id, basis: x.commission_basis, value: x.commission_value, currency: x.currency, status: x.status }))
  }

  return {
    bookings, marks, ticks, turns: moves.turns, idleNow: moves.idleNow, boxes, agents, enquiries, capacity, laneCapacity, dnd,
    dndBilled: bill.data.map((b) => ({ bookingId: b.booking_id, amount: Number(b.amount) || 0, currency: b.currency ?? '', status: b.status ?? '', invoiced: !!b.invoice_id })),
    waivedDays,
    mnr: est.data.map((e) => ({ containerNo: byBoxId.get(e.container_id) ?? '', bookingId: e.returned_on_booking_id, stage: e.stage ?? '', recovered: !!e.recovery_invoice_id, chargeTo: e.charge_to })),
    charges, invoices, settlements, agreements, emptyMoves, idleLimit, fieldsOn, errors,
  }
}

/** A customer's lanes with all forwarders (party_lane_capacity, Admin only; empty until 1950 is applied). */
export async function loadLaneCapacity(partyId?: string): Promise<LaneCap[]> {
  const company = useAuthStore.getState().activeCompanyId
  let q = supabase.from('party_lane_capacity').select('id, party_id, direction, pol, pod, boxes_per_month, current_forwarder, line, note')
  if (company) q = q.eq('tenant_id', company)
  if (partyId) q = q.eq('party_id', partyId)
  const { data, error } = await q.order('pol')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: s(r.id), partyId: s(r.party_id), direction: r.direction ? s(r.direction) : null, pol: r.pol ? s(r.pol) : null, pod: r.pod ? s(r.pod) : null,
    boxesPerMonth: n(r.boxes_per_month), currentForwarder: r.current_forwarder ? s(r.current_forwarder) : null, line: r.line ? s(r.line) : null, note: r.note ? s(r.note) : null,
  }))
}
