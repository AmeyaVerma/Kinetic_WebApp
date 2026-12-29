import { containerBreakdown, groupTypes } from '../../lib/containerLabel'
import { coalesce } from '../../lib/coalesce'
import { supabase } from '../../lib/supabaseClient'
import { checklistFor, docDue } from '../../lib/docChecklist'
import { companyKindOf } from '../../lib/companyKind'
import { featureOn } from '../../lib/features'
import { useAuthStore } from '../../store/useAuthStore'
import { isoDay, nameKey, pickSpelling, todayIso, addDays } from './format'
import { ownSteps } from '../rks-booking/lifecycleSpec'
import { plainStepName, stepProgress, type ProgTick } from '../../lib/stepProgress'
import { onBoard } from '../../lib/onBoard'
import { holdWord, retiredMark } from '../../lib/holdReasons'
import { needsJobOrder } from '../../lib/jobOrders'
import { fpodDiffersFrom } from '../../lib/fpod'
import { teuOfBooking } from '../reports/ops/teu'

/**
 * T2 data: the rows behind Home, Bookings, Tracker, Free days and DSR. No money column is ever selected here
 * (no sell, buy, rate, amount, currency). Money comes only from the admin* loaders, which the screens call only for an Admin.
 * Test bookings and deleted bookings are left out once, here.
 */

/** Columns read for every booking row. Every one exists today (checked against the store mapping). None is money. */
const BOOKING_COLS = [
  'id', 'ref', 'booking_type', 'mode', 'customer_id', 'customer_name', 'agent_name', 'agent_ref', 'agent_booking_no', 'line_booking_no', 'customer_reference',
  'origin', 'destination', 'port_of_loading', 'port_of_loading_id', 'origin_port_id', 'destination_port_id',
  'line_name', 'vessel_name', 'voyage_no', 'pol_etd', 'pol_eta', 'pod_eta', 'eta', 'etd', 'number_of_containers',
  'lc_stage', 'lc_closed', 'lc_last_at', 'lc_last_step', 'lc_last_by', 'lc_done', 'lc_total', 'lc_next',
  'on_hold', 'hold_reason', 'remark', 'created_at', 'closed_at', 'workflow_status', 'cfs_name', 'fpod', 'fpod_port_id', 'hbl_no',
  'size_of_container', 'container_type',
].join(', ')

export interface OpsBooking {
  id: string
  /** 1610 (RKS): Paid, Pending or Not invoiced, filled in by the DSR and Customer sheet from rks_booking_pay_status. Never an amount. */
  payStatus?: string
  ref: string
  type: 'Import' | 'Export' | ''
  mode: string
  customer: string
  customerKey: string
  agent: string
  theirRef: string
  /** The customer's own reference (their PO or order number), as typed on New booking or Shipment. */
  customerRef?: string
  /** The shipping line's booking number as typed on the booking (blank when not entered yet). Drives Bookings > Booking pending. */
  lineBookingNo: string
  pol: string
  pod: string
  /** Final port of discharge, when the booking has one. */
  fpod: string
  fpodId?: string | null
  polId: string | null
  podId: string | null
  line: string
  vessel: string
  voyage: string
  etd: string | null
  eta: string | null
  containers: number
  /** TEU by the rule Reports uses (reports/ops/teu.ts), and the containers left out of it because no size is known anywhere. */
  teu: number
  unsized: number
  containerNos: string[]
  /** Siddharth 56: "8 × 40'RF, 2 × 20'GP" from the container rows, else the booking's own size and type (one shared formatter). */
  sizeType: string
  stage: string
  closed: boolean
  lastAt: string | null
  lastStep: string | null
  lastBy: string | null
  done: number
  total: number
  serverNext: string | null
  onHold: boolean
  holdReason: string | null
  remark: string
  created: string
  closedAt: string | null
  cancelled: boolean
  cfs: string
  createdBy: string | null
  /** The cargo customer: the consignee on an import, the shipper on an export; the booking party when that is blank. */
  cargoCustomer: string
  cargoKey: string
  /** Customer sheet: HBL and MBL numbers and the shipper and consignee as typed on the booking (blank before their columns can be read). */
  hbl: string
  mbl: string
  shipper: string
  consignee: string
  /** Which lifecycle list the booking follows: true = its mode's own list, false = the old list for every mode, null = not read. */
  lcV3: boolean | null
  /** An import whose every container has its Empty return date in (Siddharth, 24 Dec): it is finished for the customer, so the Customer sheet leaves it out. */
  emptiesBack?: boolean
  /** M6 40/53/152: the database stage (rks_booking_stages, migration 0800). Null until 0800 is applied; screens then use their old rule. */
  engine: OpsEngine | null
  /** The booking party (the customer: one field on the booking) by its Parties id, and the name the Parties master gives it. */
  partyId: string | null
  partyName: string
}

/** One booking's row of rks_booking_stages (0800). The list chip, Home, Tracker and DSR all read it, so they agree. */
export interface OpsEngine {
  stageNo: number
  status: string
  chip: ChipKind
  chipLabel: string
  onWater: boolean
  byDate: boolean
  etdPassedNotSailed: boolean
  etaPassedNotArrived: boolean
}

const s = (v: unknown): string => (v == null ? '' : String(v))

import { readAll } from '../../lib/readAll'
import { allEmptiesBack } from '../../lib/emptyOffload'
export { readAll }

function toBooking(r: Record<string, unknown>): OpsBooking {
  const type = r.booking_type === 'Import' ? 'Import' : r.booking_type === 'Export' ? 'Export' : ''
  return {
    id: s(r.id), ref: s(r.ref), type, mode: s(r.mode),
    customer: s(r.customer_name).trim(), customerKey: nameKey(s(r.customer_name)),
    agent: s(r.agent_name), theirRef: s(r.line_booking_no || r.agent_booking_no), customerRef: s(r.customer_reference), lineBookingNo: s(r.line_booking_no).trim(),
    pol: s(r.port_of_loading || r.origin), pod: s(r.destination), fpod: s(r.fpod), fpodId: (r.fpod_port_id ?? null) as string | null, polId: (r.port_of_loading_id ?? r.origin_port_id ?? null) as string | null, podId: (r.destination_port_id ?? null) as string | null,
    line: s(r.line_name), vessel: s(r.vessel_name), voyage: s(r.voyage_no),
    etd: (r.pol_etd ?? r.etd ?? null) as string | null, eta: (r.pod_eta ?? r.eta ?? null) as string | null,
    containers: parseInt(s(r.number_of_containers) || '0', 10) || 0, teu: 0, unsized: 0, containerNos: [], sizeType: containerBreakdown({ count: s(r.number_of_containers), size: s(r.size_of_container), type: s(r.container_type) }),
    stage: plainStepName(s(r.lc_stage)), closed: !!r.lc_closed || !!r.closed_at, lastAt: (r.lc_last_at ?? null) as string | null, lastStep: r.lc_last_step ? plainStepName(s(r.lc_last_step)) : null,
    lastBy: (r.lc_last_by ?? null) as string | null, done: Number(r.lc_done ?? 0) || 0, total: Number(r.lc_total ?? 0) || 0, serverNext: r.lc_next ? plainStepName(s(r.lc_next)) : null,
    onHold: !!r.on_hold, holdReason: (r.hold_reason ?? null) as string | null, remark: s(r.remark), created: s(r.created_at), closedAt: (r.closed_at ?? null) as string | null,
    cancelled: r.workflow_status === 'Cancelled', cfs: s(r.cfs_name), createdBy: (r.created_by ?? null) as string | null, engine: null,
    lcV3: r.lc_v3 == null ? null : !!r.lc_v3,
    partyId: (r.booking_party_id ?? null) as string | null, partyName: '',
    ...cargoOf(type, s(r.shipper).trim(), s(r.consignee).trim(), s(r.customer_name).trim()),
    hbl: s(r.hbl_no).trim(), mbl: s(r.mbl_no).trim(), shipper: s(r.shipper).trim(), consignee: s(r.consignee).trim(),
  }
}
function cargoOf(type: string, shipper: string, consignee: string, party: string): { cargoCustomer: string; cargoKey: string } {
  const name = (type === 'Import' ? consignee : type === 'Export' ? shipper : '') || party
  return { cargoCustomer: name, cargoKey: nameKey(name) }
}

/**
 * Every live (not test, not deleted, not a child HBL) booking of the active company, newest first.
 * created_by arrives with migration 0610; until it is applied the read falls back to the same columns without it.
 */
export const loadBookings = coalesce(loadBookingsOnce)
async function loadBookingsOnce(): Promise<OpsBooking[]> {
  const run = (cols: string) => readAll((from, to) => supabase.from('ff_shipments').select(cols).eq('is_test', false).is('deleted_at', null).is('parent_id', null)
    .order('created_at', { ascending: false }).order('id').range(from, to))
  // shipper and consignee feed the Customer filter, mbl_no the Customer sheet; if a column is missing the read falls back without them
  // lc_v3 picks the booking's step list (the booking page reads the same flag), so the list's "Step n of m" matches the booking header
  // booking_party_id feeds the Booking party / Customer filter; if a column is missing the read falls back without it
  let res = await run(BOOKING_COLS + ', lc_v3, booking_party_id, shipper, consignee, mbl_no, created_by')
  if (res.error) res = await run(BOOKING_COLS + ', lc_v3, shipper, consignee, mbl_no, created_by')
  if (res.error) res = await run(BOOKING_COLS + ', shipper, consignee, mbl_no, created_by')
  if (res.error) res = await run(BOOKING_COLS + ', shipper, consignee, created_by')
  if (res.error) res = await run(BOOKING_COLS + ', created_by')
  if (res.error) res = await run(BOOKING_COLS)
  if (res.error) throw new Error(res.error.message)
  const raws = (res.data as unknown as Record<string, unknown>[]) ?? []
  const rows = raws.map(toBooking)
  const rawRow = new Map(raws.map((r) => [s(r.id), { count: s(r.number_of_containers), size: s(r.size_of_container), type: s(r.container_type) }]))
  // one spelling per customer (section 10: the same name in different capitals shows once)
  const spell = new Map<string, string>()
  for (const b of rows) if (b.customerKey) spell.set(b.customerKey, spell.has(b.customerKey) ? pickSpelling(spell.get(b.customerKey)!, b.customer) : b.customer)
  for (const b of rows) if (b.customerKey) b.customer = spell.get(b.customerKey)!
  const cargoSpell = new Map<string, string>()
  for (const b of rows) if (b.cargoKey) cargoSpell.set(b.cargoKey, cargoSpell.has(b.cargoKey) ? pickSpelling(cargoSpell.get(b.cargoKey)!, b.cargoCustomer) : b.cargoCustomer)
  for (const b of rows) if (b.cargoKey) b.cargoCustomer = cargoSpell.get(b.cargoKey)!
  // the party's own name from the Parties master, read only for the parties these bookings name (id and name, never the whole master)
  const partyIds = [...new Set(rows.map((b) => b.partyId).filter((x): x is string => !!x))]
  const partyNames = new Map<string, string>()
  for (let i = 0; i < partyIds.length; i += 200) {
    // Admin test 12 Dec: Parties has no "name" column (legal_name and display_name), so this read failed and Home showed a red error box.
    const pr = await supabase.from('parties').select('id, legal_name, display_name').in('id', partyIds.slice(i, i + 200))
    for (const p of (pr.data as { id: string; legal_name: string | null; display_name: string | null }[] | null) ?? []) {
      const n = (p.legal_name || p.display_name || '').trim()
      if (n) partyNames.set(p.id, n)
    }
  }
  for (const b of rows) b.partyName = (b.partyId && partyNames.get(b.partyId)) || b.customer
  // container numbers (shown on hover) and the true container count
  const ids = rows.filter((b) => !b.closed).map((b) => b.id)
  const contRead = (cols: string) => readAll((from, to) => supabase.from('ff_containers').select(cols).order('id').range(from, to))
  const [contFirst, stages] = await Promise.all([contRead('ff_shipment_id, container_no, size_type, empty_dropoff_on'), loadStages()])
  let cont = contFirst
  if (cont.error) cont = await contRead('ff_shipment_id, container_no')
  const back = new Map<string, number>()
  // M6 40/53/152: one read of the database stage for every booking. Before 0800 the read fails and every row keeps engine: null.
  for (const b of rows) {
    const e = stages.get(b.id)
    if (!e) continue
    b.engine = e.engine
    if (!b.etd && e.etd) b.etd = e.etd
    if (!b.eta && e.eta) b.eta = e.eta
  }
  const byId = new Map<string, string[]>()
  const typesById = new Map<string, (string | null)[]>()
  for (const c of (cont.data as unknown as { ff_shipment_id: string; container_no: string | null; size_type?: string | null; empty_dropoff_on?: string | null }[] | null) ?? []) {
    if (c.empty_dropoff_on && c.empty_dropoff_on.slice(0, 10) <= todayIso()) back.set(c.ff_shipment_id, (back.get(c.ff_shipment_id) ?? 0) + 1)
    if (!byId.has(c.ff_shipment_id)) { byId.set(c.ff_shipment_id, []); typesById.set(c.ff_shipment_id, []) }
    byId.get(c.ff_shipment_id)!.push(c.container_no || '')
    typesById.get(c.ff_shipment_id)!.push(c.size_type ?? null)
  }
  void ids
  for (const b of rows) {
    const list = byId.get(b.id), raw = rawRow.get(b.id)
    const t = teuOfBooking({ rows: (typesById.get(b.id) ?? []).map((x) => ({ t: x ?? '', n: 1 })), count: raw?.count, size: raw?.size, type: raw?.type })
    b.teu = t.teu; b.unsized = t.unsized
    if (list) {
      // every container entered is back, and none of the booked ones is still missing from the list
      b.emptiesBack = b.type === 'Import' && allEmptiesBack(back.get(b.id) ?? 0, list.length, b.containers)
      b.containerNos = list.filter(Boolean); b.containers = list.length || b.containers
      b.sizeType = containerBreakdown({ count: b.containers, types: groupTypes(typesById.get(b.id) ?? []), size: raw?.size, type: raw?.type })
    }
  }
  return rows
}

const CHIP_KINDS: ChipKind[] = ['transit', 'arrived', 'customs', 'hold', 'booked', 'delivered']
/** M6: every booking's database stage in one paged read of rks_booking_stages (0800). Empty when it is not applied yet. */
async function loadStages(): Promise<Map<string, { engine: OpsEngine; etd: string | null; eta: string | null }>> {
  const out = new Map<string, { engine: OpsEngine; etd: string | null; eta: string | null }>()
  const res = await readAll((from, to) => supabase.rpc('rks_booking_stages').order('ff_id').range(from, to))
  if (res.error) return out
  for (const r of res.data as Record<string, unknown>[]) {
    if (r.stage_no == null) continue
    const chip = CHIP_KINDS.includes(r.chip as ChipKind) ? (r.chip as ChipKind) : 'booked'
    out.set(s(r.ff_id), {
      engine: {
        stageNo: Number(r.stage_no) || 0, status: onBoard(s(r.status)), chip, chipLabel: onBoard(s(r.chip_label) || s(r.status)),
        onWater: !!r.on_water, byDate: !!r.by_date, etdPassedNotSailed: !!r.etd_passed_not_sailed, etaPassedNotArrived: !!r.eta_passed_not_arrived,
      },
      etd: (r.etd ?? null) as string | null, eta: (r.eta ?? null) as string | null,
    })
  }
  return out
}

/** UN/LOCODE per sea port id, and per port name (key "name:<lower-case name>") for bookings that carry only the port text. */
export async function loadPortCodes(): Promise<Map<string, string>> {
  const portRead = (cols: string) => readAll((from, to) => supabase.from('sea_ports').select(cols).order('id').range(from, to))
  let res = await portRead('id, code, name')
  if (res.error) res = await portRead('id, code')
  const out = new Map<string, string>()
  for (const p of (res.data as { id: string; code: string | null; name?: string | null }[] | null) ?? []) {
    const c = cleanLocode(p.code)
    if (!c) continue
    out.set(p.id, c)
    if (p.name) out.set(`name:${p.name.trim().toLowerCase()}`, c)
  }
  return out
}
/** F60: a UN/LOCODE shown as five capitals (KEEMB), whatever spaces, dashes or case the master holds ("ke emb", "KE-EMB"). */
export const cleanLocode = (code: string | null | undefined): string => String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
/** F60: the port code of a list row: by the port's id, else by its name, else a code written in the text ("Mombasa (KEEMB)"). */
export function portCode(codes: Map<string, string>, id: string | null | undefined, text: string | null | undefined): string {
  if (id && codes.get(id)) return codes.get(id)!
  const t = String(text ?? '').trim()
  if (!t) return ''
  const byName = codes.get(`name:${t.toLowerCase()}`)
  if (byName) return byName
  const inBrackets = t.match(/\(\s*([A-Za-z]{2})\s?-?([A-Za-z0-9]{3})\s*\)/)
  if (inBrackets) return `${inBrackets[1]}${inBrackets[2]}`.toUpperCase()
  return /^[A-Za-z]{2}\s?-?[A-Za-z0-9]{3}$/.test(t) ? cleanLocode(t) : ''
}

export interface Step { id: string; direction: string; mode: string | null; seq: number; name: string; code: string | null; optional: boolean; closing: boolean; invoicing: boolean; phase?: number | null }

/**
 * The lifecycle step lists (section 7). T4 replaces the rows with the 27 import and 25 export steps; this reads whatever the master holds,
 * so the counts follow automatically.
 */
export async function loadSteps(): Promise<Step[]> {
  // SQL 2215: phase picks the next step on RKS's lists (the select without it is the fallback until 2215 is applied)
  let res = await supabase.from('lifecycle_steps').select('id, direction, mode, seq, name, code, optional, is_closing, invoicing, phase').eq('active', true).order('seq')
  if (res.error) res = await supabase.from('lifecycle_steps').select('id, direction, mode, seq, name, code, optional, is_closing, invoicing').eq('active', true).order('seq') as typeof res
  if (res.error) res = await supabase.from('lifecycle_steps').select('id, direction, mode, seq, name, code, optional, is_closing').eq('active', true).order('seq') as typeof res
  if (res.error) res = await supabase.from('lifecycle_steps').select('id, direction, mode, seq, name, code').eq('active', true).order('seq') as typeof res
  return ((res.data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    id: s(r.id), direction: s(r.direction), mode: (r.mode ?? null) as string | null, seq: Number(r.seq) || 0, name: s(r.name), code: (r.code ?? null) as string | null,
    optional: !!r.optional, closing: !!r.is_closing, invoicing: !!r.invoicing, phase: r.phase == null ? null : Number(r.phase),
  }))
}

const rksNow = (): boolean => { const a = useAuthStore.getState(); return a.companies.some((c) => c.id === a.activeCompanyId && companyKindOf(c.name) === 'rks') }

/** 59: the invoicing steps are left out for anyone the booking page leaves them out for (ff_steps_for), so the counts agree. */
export const visibleSteps = (steps: Step[], seeInvoiceSteps: boolean) => (seeInvoiceSteps ? steps : steps.filter((x) => !x.invoicing))

/** A booking's own step list: its direction, its mode (or steps for every mode), in order. Same list as the booking page
 * (no SI step on an import). Optional steps stay in the list; the shared helper leaves them out of the count.
 * Staff sweep 12 Dec: the booking page (ff_steps_raw) takes the steps of the booking's own mode when lc_v3 is on, else only the
 * steps with no mode. Mixing both lists made the Bookings list and Tracker say "Step 3 of 34" and "Next: Pre-alert received" while
 * the booking said "Step 3 of 28" and "Next: Booking request received". The same rule is used here when the flag is known. */
export function stepsFor(b: Pick<OpsBooking, 'type' | 'mode'> & { lcV3?: boolean | null; fpod?: string; pod?: string; fpodId?: string | null; podId?: string | null }, steps: Step[]): Step[] {
  // final decisions 14 Dec (SQL 1122): "Arrived at FPOD" belongs only to a booking whose FPOD differs from its POD, as on the booking page (ff_steps_raw)
  // 25 Dec (SQL 3430, F76; Kinetic freight SQL 3695): a booking that goes on to an ICD has no "Job order sent to CFS". 28 Dec (SQL 4017): only one whose final place is Nhava Sheva has it
  const onward = fpodDiffersFrom(b.fpod, b.pod, b.fpodId, b.podId), noJobOrder = featureOn('booking_small') && !needsJobOrder(b.fpod, b.pod)
  const mine = ownSteps(steps.filter((x) => x.direction === b.type && (x.code !== 'imp_fpod_arrived' || onward) && !(noJobOrder && x.code === 'imp_job_order')), b.type)
  if (b.lcV3 != null) {
    const want = b.lcV3 ? (b.mode || null) : null
    const exact = mine.filter((x) => (x.mode || null) === want)
    if (exact.length) return exact.sort((a, c) => a.seq - c.seq)
  }
  const modeHit = mine.filter((x) => !x.mode || x.mode === b.mode)
  return (modeHit.length ? modeHit : mine).sort((a, c) => a.seq - c.seq)
}

/** Live ticks (ticked or skipped, not unticked) per booking: booking id → step id → whether it was marked Not applicable. */
export type TickMap = Map<string, Map<string, ProgTick>>
export async function loadTicks(ids: string[]): Promise<TickMap> {
  const out: TickMap = new Map()
  if (!ids.length) return out
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 300) chunks.push(ids.slice(i, i + 300))
  const res = await Promise.all(chunks.map((c) => readAll((from, to) => supabase.from('ff_lifecycle_ticks').select('ff_shipment_id, step_id, skipped').in('ff_shipment_id', c).is('unticked_at', null).order('id').range(from, to))))
  for (const r of res) for (const t of (r.data as { ff_shipment_id: string; step_id: string; skipped: boolean | null }[] | null) ?? []) {
    if (!out.has(t.ff_shipment_id)) out.set(t.ff_shipment_id, new Map())
    out.get(t.ff_shipment_id)!.set(t.step_id, { skipped: !!t.skipped })
  }
  return out
}

export interface Progress { at: number; of: number; next: Step | null; current: Step | null; nextName: string | null; currentName: string | null; allDone: boolean }
/** 59: the step count and next step of a list row, from the same helper as the booking header and the Lifecycle tab. */
export function progressOf(b: OpsBooking, steps: Step[], ticks: TickMap | null): Progress {
  const list = stepsFor(b, steps)
  if (!list.length) return { at: b.done, of: b.total, next: null, current: null, nextName: b.serverNext ?? null, currentName: b.stage || null, allDone: false }
  const done = ticks?.get(b.id)
  if (!done && !ticks) {
    // no tick data yet: fall back to the server's own counts, the next step matched by name inside this booking's list
    const req = list.filter((x) => !x.optional)
    const nx = req.find((x) => x.name.toLowerCase() === String(b.serverNext ?? '').toLowerCase()) ?? null
    const cur = req.find((x) => x.name.toLowerCase() === b.stage.toLowerCase()) ?? null
    return { at: Math.min(b.done, req.length), of: b.total || req.length, next: nx, current: cur, nextName: nx ? plainStepName(nx.name) : b.serverNext ?? null, currentName: cur ? plainStepName(cur.name) : b.stage || null, allDone: false }
  }
  const p = stepProgress(list, done ?? new Map())
  return { at: p.done, of: p.total, next: p.next, current: p.current, nextName: p.nextName, currentName: p.currentName, allDone: p.allDone }
}

/**
 * Customer sheet: the country of each sea port, by id and by name (key "name:<lower-case name>"), in capitals, with Türkiye shown as TURKEY
 * (the same rule as the old arrival sheet function, 0760). Ports with no country are left out.
 */
export async function loadPortCountries(): Promise<Map<string, string>> {
  const res = await readAll((from, to) => supabase.from('sea_ports').select('id, name, country').order('id').range(from, to))
  const out = new Map<string, string>()
  for (const p of (res.data as { id: string; name: string | null; country: string | null }[] | null) ?? []) {
    const c = countryName(p.country)
    if (!c) continue
    out.set(p.id, c)
    if (p.name && !out.has(`name:${p.name.trim().toLowerCase()}`)) out.set(`name:${p.name.trim().toLowerCase()}`, c)
  }
  return out
}
export const countryName = (v: string | null | undefined): string => String(v ?? '').trim().replace(/T[üu]rkiye/gi, 'Turkey').toUpperCase()
/** The country of a booking's port: by the port's id, else by its name. Blank when neither is in the ports master. */
export function portCountry(countries: Map<string, string>, id: string | null | undefined, text: string | null | undefined): string {
  if (id && countries.get(id)) return countries.get(id)!
  const t = String(text ?? '').trim().toLowerCase()
  return t ? countries.get(`name:${t}`) ?? '' : ''
}

/* ── Status chip ───────────────────────────────────────────── */
export type ChipKind = 'transit' | 'arrived' | 'customs' | 'hold' | 'booked' | 'delivered'
const has = (t: string, ...words: string[]) => words.some((w) => t.includes(w))
/**
 * The status chip of a booking. M6 40/53/152: once 0800 is applied it is the database stage (ticks, container dates, ETD/ETA), the same
 * one the booking page, Home, the Tracker and the DSR show. Before that, the old rule read from the last step's name.
 */
export function chipOf(b: OpsBooking): { kind: ChipKind; label: string } {
  if (b.onHold) return { kind: 'hold', label: holdWord(b.holdReason) }
  if (b.engine) return { kind: b.engine.chip, label: b.engine.chipLabel }
  if (b.closed) return { kind: 'delivered', label: 'Closed' }
  const t = b.stage.toLowerCase()
  if (!t) return { kind: 'booked', label: 'Booked' }
  if (has(t, 'customs', 'bill of entry', 'shipping bill', 'leo', 'out of charge', 'examination')) return { kind: 'customs', label: 'At customs' }
  if (has(t, 'delivered', 'empty container returned', 'empty returned', 'job closed', 'delivery')) return { kind: 'delivered', label: 'Delivered' }
  if (has(t, 'discharged', 'arrived', 'arrival', 'cfs', 'do received', 'port out', 'igm')) return { kind: 'arrived', label: 'Arrived' }
  if (has(t, 'sailed', 'on board', 'in transit', 'pre-alert', 'bl released', 'transhipment')) return { kind: 'transit', label: 'On board' }
  return { kind: 'booked', label: 'Booked' }
}

/* ── Admin only (never called for staff) ───────────────────── */

/** Profit per booking in INR (sell minus cost, USD lines at that day's rate), from the Reports function. Admin only. */
export async function adminProfit(): Promise<Map<string, { inr: number; noRate: boolean }>> {
  const { data } = await supabase.rpc('profit_by_shipment')
  const out = new Map<string, { inr: number; noRate: boolean }>()
  for (const r of (data as { ff_shipment_id: string; sell_inr_total: number | null; cost_inr_total: number | null; sell_usd_no_rate: number; cost_usd_no_rate: number }[] | null) ?? []) {
    out.set(r.ff_shipment_id, { inr: Number(r.sell_inr_total ?? 0) - Number(r.cost_inr_total ?? 0), noRate: (r.sell_usd_no_rate ?? 0) + (r.cost_usd_no_rate ?? 0) > 0 })
  }
  return out
}

/* ── Free days ─────────────────────────────────────────────── */
export interface FreeRow {
  ffId: string; ref: string; customer: string; line: string; container: string; size: string; cfs: string
  discharged: string | null; returned: string | null; freeDays: number | null; ends: string | null; left: number | null; over: number; risk: string
  /** detention exposure; filled only for Admin and Accounts */
  exposure: number | null; currency: string | null
}

/**
 * The free-days board. Staff read `rks_free_days_staff` (migration 0611: same rows, no money column). Admin and Accounts read the
 * existing tracker, which carries the expected detention. Until 0611 is applied, staff get an error message rather than a money read.
 */
export async function loadFreeDays(moneyAllowed: boolean): Promise<{ rows: FreeRow[]; error: string | null }> {
  const fn = moneyAllowed ? 'rks_detention_tracker' : 'rks_free_days_staff'
  const { data, error } = await supabase.rpc(fn, { p_include_test: false })
  if (error) return { rows: [], error: moneyAllowed ? error.message : 'The free-days list is not switched on for your role yet.' }
  const rows = ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
    ffId: s(r.ff_id), ref: s(r.ref), customer: s(r.customer), line: s(r.line_name), container: s(r.container_no), size: s(r.size_type), cfs: s(r.cfs_name ?? r.terminal),
    discharged: (r.discharged_on ?? null) as string | null, returned: (r.returned_on ?? null) as string | null, freeDays: r.free_days == null ? null : Number(r.free_days),
    ends: (r.free_ends_on ?? null) as string | null, left: r.days_left == null ? null : Number(r.days_left), over: Number(r.over_days ?? 0) || 0, risk: s(r.risk),
    exposure: moneyAllowed && r.expected != null ? Number(r.expected) : null, currency: moneyAllowed ? ((r.currency ?? null) as string | null) : null,
  }))
  return { rows, error: null }
}

/* ── Helpers for views ─────────────────────────────────────── */
export const isLive = (b: OpsBooking) => !b.closed && !b.cancelled
/**
 * Bookings > Booking pending (Ameya, 19 Dec: "a Booking pending list for those bookings who's line Booking number isnt put yet").
 * Live sea bookings (not closed, not cancelled) with no line booking number. Air and road bookings have no line booking number field,
 * so they never show. Delivered and on-hold bookings never show either (21 Dec).
 */
export const lineBookingPending = (b: OpsBooking) =>
  isLive(b) && b.mode !== 'Air' && b.mode !== 'Road' && !b.lineBookingNo
  // 21 Dec (Siddharth, "remove this from booking pending" ... "Both"): delivered bookings and on-hold bookings leave the list
  && !b.onHold && chipOf(b).kind !== 'delivered'
/** Monday and Sunday of the week that holds `today` (IST calendar days, yyyy-mm-dd). */
export function weekOf(today = todayIso()): { from: string; to: string } {
  const dow = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7 // Monday 0 ... Sunday 6
  const from = addDays(today, -dow)
  return { from, to: addDays(from, 6) }
}
/** Siddharth, 23 Dec: the Arriving and Sailing cards and lists look 15 days ahead (was 11). */
export const AHEAD_DAYS = 15
/**
 * Siddharth 47, the Arriving rule: an Import booking that is still open, not yet arrived (or later), whose POD ETA falls in this
 * calendar week, Monday to Sunday. An ETA earlier this week that has not been marked arrived still counts; exports never do.
 */
export const arrivingThisWeek = (b: OpsBooking, today = todayIso()) => {
  const e = isoDay(b.eta)
  if (!isLive(b) || b.type !== 'Import' || !e) return false
  const k = chipOf(b).kind
  if (k === 'arrived' || k === 'customs' || k === 'delivered') return false
  return e >= weekOf(today).from && e <= addDays(today, AHEAD_DAYS)
}
/**
 * Siddharth, 22 Dec ("make the arriving/sailing card for everyone for 11 days"; 15 since 23 Dec): Arriving and Sailing look 15 days ahead for every role
 * (was Monday to Sunday). An ETA/ETD earlier this week that has not moved on still counts, so a late ship does not drop off.
 * Older note: ("show only arriving in the next 11 days for capt. khurana"): the same Import rule as Arriving this week, but the window is
 * today up to 15 days ahead (the same 15 days as Freight invoices not raised, lib/freightDue.ts). An ETA earlier this week that has not been
 * marked arrived still counts, so a late ship does not drop off his list.
 */
export const arrivingNextDays = (b: OpsBooking, today = todayIso(), days = AHEAD_DAYS) => {
  const e = isoDay(b.eta)
  if (!isLive(b) || b.type !== 'Import' || !e) return false
  const k = chipOf(b).kind
  if (k === 'arrived' || k === 'customs' || k === 'delivered') return false
  return e >= weekOf(today).from && e <= addDays(today, days)
}
/**
 * Ameya, 21 Dec ("Add sailing this week"): an Import booking that is still open and not yet arrived (or later), whose POL ETD
 * (the day the vessel leaves the origin port) falls in this calendar week, Monday to Sunday. Same week as Arriving this week.
 */
export const sailingThisWeek = (b: OpsBooking, today = todayIso()) => {
  const d = isoDay(b.etd)
  if (!isLive(b) || b.type !== 'Import' || !d) return false
  const k = chipOf(b).kind
  if (k === 'arrived' || k === 'customs' || k === 'delivered') return false
  return d >= weekOf(today).from && d <= addDays(today, AHEAD_DAYS)
}
export const notUpdated7 = (b: OpsBooking, today = todayIso()) => isLive(b) && !(b.onHold && retiredMark(b.holdReason) === 'Number free to reuse') && (isoDay(b.lastAt ?? b.created) ?? today) < addDays(today, -7)

/** "Mine": the bookings I made (created_by, from 0610) or whose last step I ticked. */
export function isMine(b: OpsBooking, me: { id?: string | null; name?: string | null } | null | undefined): boolean {
  if (!me) return false
  if (b.createdBy && me.id && b.createdBy === me.id) return true
  return !!me.name && !!b.lastBy && nameKey(b.lastBy) === nameKey(me.name)
}

/** Documents pending (section 10): the live bookings whose mandatory document checklist is incomplete. At RKS a document counts once its step is
 * reached (F168, docDue): a booking that has not sailed is not pending for want of a DO. Closing still needs every one of them. */
export async function loadDocsIncomplete(live: OpsBooking[]): Promise<Set<string>> {
  const ids = live.map((b) => b.id), rks = rksNow()
  const files = new Map<string, Set<string>>()
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await readAll((from, to) => supabase.from('ff_doc_files').select('ff_shipment_id, slot, status').in('ff_shipment_id', ids.slice(i, i + 300)).is('deleted_at', null).order('id').range(from, to))
    for (const f of (data as { ff_shipment_id: string; slot: string; status: string | null }[] | null) ?? []) {
      if (f.status === 'Superseded') continue
      if (!files.has(f.ff_shipment_id)) files.set(f.ff_shipment_id, new Set())
      files.get(f.ff_shipment_id)!.add(f.slot)
    }
  }
  const out = new Set<string>()
  for (const b of live) {
    if (!b.type) continue
    const have = files.get(b.id) ?? new Set<string>()
    const items = checklistFor({ bookingType: b.type, mode: b.mode as never, hazmatStatus: undefined }, have)
    const at = chipOf({ ...b, onHold: false }).kind, arrived = at === 'arrived' || at === 'delivered' || (at === 'customs' && b.type === 'Import')
    const due = { type: b.type, arrived, sailed: arrived || at === 'transit', lineNo: !!b.lineBookingNo.trim() }
    if (items.some((c) => c.mandatory && !have.has(c.slot) && !(c.either && have.has(c.either)) && (!rks || docDue(c.slot, due)))) out.add(b.id)
  }
  return out
}

/** Bookings the server marks at risk, with its reasons. */
export async function loadAtRisk(): Promise<Map<string, string[]>> {
  const { data } = await supabase.rpc('rks_at_risk')
  const m = new Map<string, string[]>()
  for (const r of (data as { ff_id: string; reasons: string[] | null }[] | null) ?? []) m.set(r.ff_id, r.reasons ?? [])
  return m
}

/** Vessel and voyage on one line. Bug 44: when the vessel field already holds the voyage (as some imported rows do), show it once, not "AX650R AX650R". */
export function vesselVoyage(vessel: string, voyage: string): string {
  const v = (vessel ?? '').trim(); const y = (voyage ?? '').trim()
  if (!v) return y
  if (!y || v.toLowerCase() === y.toLowerCase() || v.toLowerCase().endsWith(` ${y.toLowerCase()}`)) return v
  return `${v} ${y}`
}
