import { supabase } from '../../lib/supabaseClient'
import { isMissing } from './KlState'
import { klNextStep } from '../../components/kinetic/klBookingRules'

/**
 * P3 data for NVOCC bookings (K02, K04, K05). The status, the boxes and the CRO come from 1004. Before 1004 is applied
 * every call returns `missing: true` and the screens fall back to the old milestone status with a "not switched on" note.
 */
export interface KlBookingStatus { status: string; allocated: number; picked: number; atPort: number; returned: number }

export async function loadBookingStatuses(ids: string[]): Promise<{ map: Map<string, KlBookingStatus>; missing: boolean }> {
  const map = new Map<string, KlBookingStatus>()
  if (!ids.length) return { map, missing: false }
  const [{ data, error }, closed] = await Promise.all([supabase.rpc('kl_booking_statuses', { p_ids: ids }), closedBookingIds(ids)])
  if (isMissing(error)) return { map, missing: true }
  for (const r of (data ?? []) as { booking_id: string; status: string; allocated: number; picked: number; at_port: number; returned: number }[]) {
    map.set(r.booking_id, { status: withClosed(r.status, closed.has(r.booking_id)), allocated: r.allocated, picked: r.picked, atPort: r.at_port, returned: r.returned })
  }
  return { map, missing: false }
}

/**
 * Sweep items 21 and 28: a booking whose Lifecycle "Close" step (lc_close) has a date is Closed. The database status learns this with
 * SQL 1400; until that is applied the screens read the step themselves. Cancelled stays Cancelled.
 */
export async function closedBookingIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const { data } = await supabase.from('booking_milestones').select('booking_id').eq('key', 'lc_close').not('completed_at', 'is', null).in('booking_id', ids)
  return new Set(((data ?? []) as { booking_id: string }[]).map((x) => x.booking_id))
}
export const withClosed = (status: string | null, closed: boolean): string => (closed && status !== 'Cancelled' ? 'Closed' : status ?? '')

/**
 * Admin only: sell minus buy per currency (K-F22). Reads the same costing source as the booking's Overview and Rates
 * tabs: the booking_charge_lines view (the masked read of booking_charges). The table itself is read only when the view
 * is not there.
 */
export async function loadBookingProfit(ids: string[]): Promise<Map<string, Record<string, number>>> {
  const out = new Map<string, Record<string, number>>()
  if (!ids.length) return out
  let res = await supabase.from('booking_charge_lines').select('booking_id, type, amount, currency').in('booking_id', ids)
  if (res.error) res = await supabase.from('booking_charges').select('booking_id, type, amount, currency').in('booking_id', ids)
  for (const r of (res.data ?? []) as { booking_id: string; type: string; amount: number; currency: string | null }[]) {
    const m = out.get(r.booking_id) ?? {}
    const cur = r.currency ?? 'INR'
    m[cur] = (m[cur] ?? 0) + (r.type === 'sell' ? 1 : -1) * Number(r.amount ?? 0)
    out.set(r.booking_id, m)
  }
  return out
}

/** Admin only (SQL 3732): the profit Finance and the Company report show for each NVOCC booking; null profit = a cost is missing, and `missing` names it. null = could not be read. */
export async function loadListProfit(): Promise<Map<string, { profit: number | null; missing: string[] }> | null> {
  const { data, error } = await supabase.rpc('kl_booking_profits')
  if (error || !Array.isArray(data)) return null
  return new Map((data as { booking_id: string; profit: number | null; missing: string[] | null }[]).map((r) => [r.booking_id, { profit: r.profit === null ? null : Number(r.profit), missing: r.missing ?? [] }]))
}

export interface KlCostLine { id: string; name: string; type: 'buy' | 'sell'; amount: number; currency: string; vendorId: string | null }
/** The costing lines of many bookings at once, for the MD view's list: the same lines the Rates card adds up. */
export async function loadCostLinesOf(ids: string[]): Promise<Map<string, KlCostLine[]>> {
  const out = new Map<string, KlCostLine[]>(), parts = Array.from({ length: Math.ceil(ids.length / 80) }, (_, i) => ids.slice(i * 80, i * 80 + 80))
  const got = await Promise.all(parts.map((p) => supabase.from('booking_charge_lines').select('id, booking_id, charge_name, type, amount, currency, vendor_id').in('booking_id', p)))
  for (const g of got) for (const r of (g.data ?? []) as { id: string; booking_id: string; charge_name: string | null; type: string; amount: number | null; currency: string | null; vendor_id: string | null }[]) out.set(r.booking_id, [...(out.get(r.booking_id) ?? []), { id: r.id, name: r.charge_name ?? 'Charge', type: r.type === 'buy' ? 'buy' : 'sell', amount: Number(r.amount ?? 0), currency: (r.currency ?? 'USD').toUpperCase(), vendorId: r.vendor_id }])
  return out
}
/**
 * One booking's costing lines, the one source for Overview, Rates and the list's profit (K-F22). `fromTable` is true
 * when the view was missing and the table was read instead (marked on screen).
 */
/** SQL 4054: the ocean freight sell as typed, per container, by charge line. Empty where it cannot be read. */
export async function loadPerBox(bookingId: string): Promise<Record<string, number>> {
  const { data } = await supabase.from('booking_charges').select('id, per_box').eq('booking_id', bookingId).not('per_box', 'is', null)
  return Object.fromEntries(((data ?? []) as { id: string; per_box: number }[]).map((r) => [r.id, Number(r.per_box)]))
}

export async function loadCostLines(bookingId: string): Promise<{ lines: KlCostLine[]; fromTable: boolean; error: string | null }> {
  const cols = 'id, charge_name, type, amount, currency, vendor_id'
  let fromTable = false
  let res = await supabase.from('booking_charge_lines').select(cols).eq('booking_id', bookingId)
  if (res.error) { fromTable = true; res = await supabase.from('booking_charges').select(cols).eq('booking_id', bookingId) }
  type R = { id: string; charge_name: string | null; type: string; amount: number | null; currency: string | null; vendor_id: string | null }
  return {
    fromTable, error: res.error?.message ?? null,
    lines: ((res.data ?? []) as R[]).map((r) => ({ id: r.id, name: r.charge_name ?? 'Charge', type: r.type === 'buy' ? 'buy' : 'sell', amount: Number(r.amount ?? 0), currency: (r.currency ?? 'USD').toUpperCase(), vendorId: r.vendor_id })),
  }
}

export interface KlCro {
  id: string; croNo: string | null; sizeGroup: string | null; qty: number; depotId: string | null
  /** where the depot of the CRO is now: a CRO can stay at a depot that was merged into another (3737) */ depotNow: string | null; depotName: string | null
  validUntil: string | null; releasedTo: string | null; freeDays: number | null; version: number; status: string
  issuedAt: string | null; voidedAt: string | null; voidReason: string | null
}
export interface KlBookingBox {
  id: string; containerId: string; containerNo: string; size: string | null; type: string | null; sizeGroup: string
  fleetStatus: string | null; croId: string | null; sealNo: string | null; vgmKg: number | null; vgmBy: string | null
  allocatedAt: string; pickedAt: string | null; releasedAt: string | null; releaseReason: string | null
}

const CRO_COLS = 'id, cro_no, size_group, qty, depot_id, valid_until, released_to, free_days, version, status, issued_at, voided_at, void_reason'
const BOX_COLS = 'id, container_id, cro_id, size_group, seal_no, vgm_kg, vgm_by, allocated_at, picked_at, released_at, release_reason'

export async function loadBookingBoxes(bookingId: string): Promise<{ boxes: KlBookingBox[]; cros: KlCro[]; missing: boolean; error: string | null }> {
  const [b, c] = await Promise.all([
    supabase.from('booking_containers').select(BOX_COLS).eq('booking_id', bookingId).order('allocated_at'),
    supabase.from('cro_documents').select(CRO_COLS).eq('booking_id', bookingId).order('version', { ascending: false }),
  ])
  if (isMissing(b.error) || isMissing(c.error)) return { boxes: [], cros: [], missing: true, error: null }
  const err = b.error?.message ?? c.error?.message ?? null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (b.data ?? []) as any[]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const crows = (c.data ?? []) as any[]
  const cIds = [...new Set(rows.map((r) => r.container_id))]
  const dIds = [...new Set(crows.map((r) => r.depot_id).filter(Boolean))]
  const dMap = new Map<string, { id: string; name: string; merged_into: string | null }>()
  const readDepots = async (ids: string[]) => { // with the depots they were merged into
    for (let need = ids; need.length; need = [...new Set([...dMap.values()].map((d) => d.merged_into))].filter((x): x is string => !!x && !dMap.has(x))) {
      const { data } = await supabase.from('empty_depots').select('id, name, merged_into').in('id', need)
      if (!data?.length) return
      for (const d of data as { id: string; name: string; merged_into: string | null }[]) dMap.set(d.id, d)
    }
  }
  const [cs] = await Promise.all([
    cIds.length ? supabase.from('containers').select('id, container_no, size, container_type, fleet_status').in('id', cIds) : Promise.resolve({ data: [] }),
    readDepots(dIds),
  ])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cMap = new Map(((cs.data ?? []) as any[]).map((r) => [r.id, r]))
  const depotNow = (id: string | null) => { for (let n = 0; id && n < 20; n++) { const to = dMap.get(id)?.merged_into; if (!to || !dMap.has(to)) break; id = to } return id }
  return {
    missing: false, error: err,
    boxes: rows.map((r) => {
      const k = cMap.get(r.container_id)
      return { id: r.id, containerId: r.container_id, containerNo: k?.container_no ?? '—', size: k?.size ?? null, type: k?.container_type ?? null,
        sizeGroup: r.size_group, fleetStatus: k?.fleet_status ?? null, croId: r.cro_id, sealNo: r.seal_no, vgmKg: r.vgm_kg == null ? null : Number(r.vgm_kg),
        vgmBy: r.vgm_by, allocatedAt: r.allocated_at, pickedAt: r.picked_at, releasedAt: r.released_at, releaseReason: r.release_reason }
    }),
    // Bug 46: keep CROs issued before 1004 too (no size group). The server's status counts them, so the tab must list them.
    cros: crows.map((r) => { const at: string | null = r.voided_at ? r.depot_id : depotNow(r.depot_id); return { id: r.id, croNo: r.cro_no, sizeGroup: r.size_group, qty: Number(r.qty ?? 1), depotId: r.depot_id,
      depotNow: at, depotName: at ? dMap.get(at)?.name ?? null : null, validUntil: r.valid_until, releasedTo: r.released_to, freeDays: r.free_days,
      version: Number(r.version ?? 1), status: r.status, issuedAt: r.issued_at, voidedAt: r.voided_at, voidReason: r.void_reason } }),
  }
}

/** Run a 1004 function; returns the database's own message on refusal. */
export async function klRpc(fn: string, args: Record<string, unknown>): Promise<string | null> {
  const { error } = await supabase.rpc(fn, args)
  return error ? error.message : null
}

/** "40HC", "20GP" from a booking's own size text. */
export function bookingSizeGroup(size: string | null | undefined, type: string | null | undefined): string {
  const n = (size ?? type ?? '').match(/\d+/)?.[0] ?? ''
  const t = (type ?? '').toUpperCase().replace(/^\d+/, '').trim()
  const tt = t === 'REF' || t === 'RH' ? 'RF' : t === 'HD' || !t ? 'GP' : t
  return `${n}${tt}`
}

/**
 * What the team does next, from the worked-out status. Kept for the list page; the full answer (CRO expiry, surveyor,
 * release gate) is klNextStep in src/components/kinetic/klBookingRules.ts, which this calls.
 */
export function nextStepFor(status: string, direction: string, s: KlBookingStatus | undefined, qty: number, more: { hasHbl?: boolean; doOut?: boolean; sailDue?: boolean } = {}): string {
  // sweep item 21: a closed booking has no next step
  if (!status || status === 'Cancelled' || status === 'Closed') return '—'
  if (status === 'Hold') return 'Admin: release the hold'
  return klNextStep({ status, direction, qty, allocated: s?.allocated, atPort: s?.atPort, hasSurveyor: true, hasEmptyYard: true,
    cro: status === 'CRO issued' ? { state: 'Live', validUntil: null } : null, ...more }).label
}
