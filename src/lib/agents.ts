import { laterDay } from './nvoccCounts'
import { decidedStatus } from './bookingFilters'
import { supabase } from './supabaseClient'
import { loadRequestDates, compareNewestFirst } from './bookingOrder'

/** RKS Phase 7: one definition of an agent's bookings and the four header figures, so a figure can never disagree with its tab. */

export interface AgentRow {
  id: string
  tenant_id: string
  code: string | null
  name: string
  legal_name: string | null
  country: string | null
  city: string | null
  address: string | null
  website: string | null
  network: string | null
  notes: string | null
  status: string
  review_status: string | null
  review_note: string | null
  /** A test agent (flagged, never deleted): left out of the default view. */
  is_test?: boolean
  /** The agent's party record in the Parties master (own company only); Invoices & bills uses this link and nothing else. */
  party_id?: string | null
  /** Part E (1180): the agent's default currency, USD unless set. Undefined until 1180 is applied. */
  default_currency?: string | null
  created_at: string
  /** Set while a staff add waits for an Admin's approval; only the adder (and approvers) can see the row. */
  pending_by?: string | null
}

export type AgentStatus = 'Active' | 'Needs review' | 'Inactive'
/** Inactive wins; otherwise a flagged agent reads Needs review. */
export const agentStatus = (a: Pick<AgentRow, 'status' | 'review_status'>): AgentStatus =>
  a.status === 'Inactive' ? 'Inactive' : a.review_status === 'Needs review' ? 'Needs review' : 'Active'

export const AGENT_COLUMNS = 'id, tenant_id, code, name, legal_name, country, city, address, website, network, notes, status, review_status, review_note, party_id, created_at, is_test, pending_by'

export interface AgentBooking {
  id: string
  agentId: string
  ref: string
  type: string
  pol: string
  pod: string
  line: string
  containers: number
  /** Container rows entered on the booking (what the Agents list counts); `containers` falls back to the typed number. */
  containerRows: number
  /** The same Booked / Open / Hold / Closed / Cancelled status as the booking list and the Reports tab. */
  status: string
  stage: string
  pct: number
  closed: boolean
  /** ETA for an Import, ETD for an Export. */
  date: string | null
  created: string
  requestDate?: string | null
}

/** The Indian financial year (1 April to 31 March) that contains the given day, as ISO start and end. */
export function financialYear(d = new Date()): { start: string; end: string; label: string } {
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1
  return { start: `${y}-04-01`, end: `${y + 1}-03-31`, label: `${y}-${String((y + 1) % 100).padStart(2, '0')}` }
}

const SELECT = 'id, ref, booking_type, port_of_loading, origin, destination, line_name, number_of_containers, lc_stage, lc_done, lc_total, lc_closed, eta, etd, pod_eta, pol_etd, created_at, agent_ref, workflow_status, on_hold'

/**
 * Every RKS booking where the agent is set (one agent), or every booking that has an agent (none given).
 * 116: test bookings and split (child) bookings are left out, exactly as the Agents list's database functions do, so the
 * page, its header and the list give the same counts.
 */
export async function loadAgentBookings(agentId?: string): Promise<AgentBooking[]> {
  let q = supabase.from('ff_shipments').select(SELECT).is('deleted_at', null).eq('is_test', false).is('parent_id', null)
  q = agentId ? q.eq('agent_ref', agentId) : q.not('agent_ref', 'is', null)
  const { data } = await q.order('created_at', { ascending: false }).limit(5000)
  // containers: the booking's container rows (Phase 5); the typed number on the booking is only the fallback
  const ids = ((data as { id: string }[]) ?? []).map((r) => r.id)
  const reqDates = await loadRequestDates()
  const counts = new Map<string, number>()
  if (ids.length) {
    const { data: cs } = await supabase.from('ff_containers').select('ff_shipment_id').in('ff_shipment_id', ids.slice(0, 1000)).limit(100000)
    for (const c of (cs as { ff_shipment_id: string }[]) ?? []) counts.set(c.ff_shipment_id, (counts.get(c.ff_shipment_id) ?? 0) + 1)
  }
  const rows = ((data as Record<string, unknown>[]) ?? []).map((r): AgentBooking => {
    const imp = r.booking_type === 'Import'
    const total = Number(r.lc_total ?? 0)
    return {
      id: String(r.id), agentId: String(r.agent_ref), ref: String(r.ref ?? ''), type: String(r.booking_type ?? ''),
      pol: String(r.port_of_loading ?? r.origin ?? ''), pod: String(r.destination ?? ''), line: String(r.line_name ?? ''),
      containers: counts.get(String(r.id)) ?? (parseInt(String(r.number_of_containers ?? '0'), 10) || 0),
      containerRows: counts.get(String(r.id)) ?? 0,
      status: decidedStatus({ workflowStatus: ((r.workflow_status as string | null) ?? undefined) as Parameters<typeof decidedStatus>[0]['workflowStatus'], onHold: !!r.on_hold, lcClosed: !!r.lc_closed, lcDone: Number(r.lc_done ?? 0) }),
      stage: String(r.lc_stage || 'Not started'), pct: total > 0 ? Math.round((Number(r.lc_done ?? 0) / total) * 100) : 0,
      closed: !!r.lc_closed,
      date: ((imp ? (r.pod_eta ?? r.eta) : (r.pol_etd ?? r.etd)) as string | null) ?? null,
      created: String(r.created_at ?? ''),
      requestDate: reqDates.get(String(r.id)) ?? null,
    }
  })
  return rows.sort((a, b) => compareNewestFirst({ requestDate: a.requestDate, createdAt: a.created, ref: a.ref }, { requestDate: b.requestDate, createdAt: b.created, ref: b.ref }))
}

const iso = (s: string) => s.slice(0, 10)
/** The booking's creation day in India (the database counts the financial year by created_at in Asia/Kolkata). */
const created = (r: AgentBooking) => r.created ? new Date(new Date(r.created).getTime() + 330 * 60000).toISOString() : ''
/** 116/117: the date shown and filtered on everywhere for an agent's bookings: the booking request date, else the creation date. */
export const bookingDate = (r: Pick<AgentBooking, 'requestDate' | 'created'>) => (r.requestDate || r.created || '').slice(0, 10)

/** The four header figures. The Bookings tab lists exactly the rows these are counted from. */
export function agentStats(rows: AgentBooking[], fy = financialYear()) {
  const inFy = rows.filter((r) => iso(created(r)) >= fy.start && iso(created(r)) <= fy.end)
  const last = [...rows].sort((a, b) => bookingDate(b).localeCompare(bookingDate(a)))[0] ?? null // by booking date, as the Agents list
  return {
    bookingsFy: inFy.length,
    activeShipments: rows.filter((r) => !r.closed).length,
    containersFy: inFy.reduce((n, r) => n + r.containerRows, 0),
    last,
  }
}

/** Part E (final decisions): the extra Agents list columns, worked out on the page so no new SQL is needed for them. */
export interface AgentListExtras { teuFy: number; lanes: string[]; docs: number; /** the last booking date (request date, else the day it was added), as on the agent's page */ last?: string | null }

/**
 * Per agent: containers (TEU) on bookings made this financial year, the main load ports (top three by bookings, all years) and
 * how many documents are uploaded on its Documents tab. TEU comes from rks_booking_volumes (0803); when that cannot be read the
 * column falls back to container rows, one TEU each.
 */
export async function loadAgentListExtras(fy = financialYear()): Promise<Map<string, AgentListExtras>> {
  const out = new Map<string, AgentListExtras>()
  const get = (id: string) => { let e = out.get(id); if (!e) { e = { teuFy: 0, lanes: [], docs: 0 }; out.set(id, e) } return e }
  const { data } = await supabase.from('ff_shipments').select('id, agent_ref, port_of_loading, origin, created_at')
    .is('deleted_at', null).eq('is_test', false).is('parent_id', null).not('agent_ref', 'is', null).limit(20000)
  const rows = (data as { id: string; agent_ref: string; port_of_loading: string | null; origin: string | null; created_at: string }[]) ?? []
  const ports = new Map<string, Map<string, number>>()
  const fyIds: string[] = []
  const agentOf = new Map<string, string>()
  const asked = await loadRequestDates()
  for (const r of rows) {
    agentOf.set(r.id, r.agent_ref)
    const e = get(r.agent_ref); e.last = laterDay(bookingDate({ requestDate: asked.get(r.id) ?? null, created: r.created_at }), e.last)
    const pol = (r.port_of_loading || r.origin || '').trim()
    if (pol) { const m = ports.get(r.agent_ref) ?? new Map<string, number>(); m.set(pol, (m.get(pol) ?? 0) + 1); ports.set(r.agent_ref, m) }
    const day = new Date(new Date(r.created_at).getTime() + 330 * 60000).toISOString().slice(0, 10)
    if (day >= fy.start && day <= fy.end) fyIds.push(r.id)
  }
  for (const [id, m] of ports) get(id).lanes = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([p]) => p)
  for (let i = 0; i < fyIds.length; i += 500) {
    const chunk = fyIds.slice(i, i + 500)
    const v = await supabase.rpc('rks_booking_volumes', { p_ids: chunk })
    if (!v.error) {
      for (const r of (v.data as { ff_id: string; teu: number | string | null }[]) ?? []) { const a = agentOf.get(r.ff_id); if (a) get(a).teuFy += Number(r.teu ?? 0) }
    } else {
      const { data: cs } = await supabase.from('ff_containers').select('ff_shipment_id').in('ff_shipment_id', chunk).limit(100000)
      for (const c of (cs as { ff_shipment_id: string }[]) ?? []) { const a = agentOf.get(c.ff_shipment_id); if (a) get(a).teuFy += 1 }
    }
  }
  const d = await supabase.from('agent_doc_files').select('agent_id').limit(20000)
  for (const r of (d.data as { agent_id: string }[]) ?? []) get(r.agent_id).docs += 1
  return out
}
