import { supabase } from '../../lib/supabaseClient'
import { isMissing } from './KlState'

/**
 * P3 data for NVOCC bookings (K02, K04, K05). The status, the boxes and the CRO come from 1004. Before 1004 is applied
 * every call returns `missing: true` and the screens fall back to the old milestone status with a "not switched on" note.
 */
export interface KlBookingStatus { status: string; allocated: number; picked: number; atPort: number; returned: number }

export async function loadBookingStatuses(ids: string[]): Promise<{ map: Map<string, KlBookingStatus>; missing: boolean }> {
  const map = new Map<string, KlBookingStatus>()
  if (!ids.length) return { map, missing: false }
  const { data, error } = await supabase.rpc('kl_booking_statuses', { p_ids: ids })
  if (isMissing(error)) return { map, missing: true }
  for (const r of (data ?? []) as { booking_id: string; status: string; allocated: number; picked: number; at_port: number; returned: number }[]) {
    map.set(r.booking_id, { status: r.status, allocated: r.allocated, picked: r.picked, atPort: r.at_port, returned: r.returned })
  }
  return { map, missing: false }
}

/** Admin only: sell minus buy from booking charges, per currency (booking_charges is Admin-only since 0250). */
export async function loadBookingProfit(ids: string[]): Promise<Map<string, Record<string, number>>> {
  const out = new Map<string, Record<string, number>>()
  if (!ids.length) return out
  const { data } = await supabase.from('booking_charges').select('booking_id, type, amount, currency').in('booking_id', ids)
  for (const r of (data ?? []) as { booking_id: string; type: string; amount: number; currency: string | null }[]) {
    const m = out.get(r.booking_id) ?? {}
    const cur = r.currency ?? 'INR'
    m[cur] = (m[cur] ?? 0) + (r.type === 'sell' ? 1 : -1) * Number(r.amount ?? 0)
    out.set(r.booking_id, m)
  }
  return out
}

export interface KlCro {
  id: string; croNo: string | null; sizeGroup: string | null; qty: number; depotId: string | null; depotName: string | null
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
  const [cs, ds] = await Promise.all([
    cIds.length ? supabase.from('containers').select('id, container_no, size, container_type, fleet_status').in('id', cIds) : Promise.resolve({ data: [] }),
    dIds.length ? supabase.from('empty_depots').select('id, name').in('id', dIds) : Promise.resolve({ data: [] }),
  ])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cMap = new Map(((cs.data ?? []) as any[]).map((r) => [r.id, r]))
  const dMap = new Map(((ds.data ?? []) as { id: string; name: string }[]).map((r) => [r.id, r.name]))
  return {
    missing: false, error: err,
    boxes: rows.map((r) => {
      const k = cMap.get(r.container_id)
      return { id: r.id, containerId: r.container_id, containerNo: k?.container_no ?? '—', size: k?.size ?? null, type: k?.container_type ?? null,
        sizeGroup: r.size_group, fleetStatus: k?.fleet_status ?? null, croId: r.cro_id, sealNo: r.seal_no, vgmKg: r.vgm_kg == null ? null : Number(r.vgm_kg),
        vgmBy: r.vgm_by, allocatedAt: r.allocated_at, pickedAt: r.picked_at, releasedAt: r.released_at, releaseReason: r.release_reason }
    }),
    // Bug 46: keep CROs issued before 1004 too (no size group). The server's status counts them, so the tab must list them.
    cros: crows.map((r) => ({ id: r.id, croNo: r.cro_no, sizeGroup: r.size_group, qty: Number(r.qty ?? 1), depotId: r.depot_id,
      depotName: r.depot_id ? dMap.get(r.depot_id) ?? null : null, validUntil: r.valid_until, releasedTo: r.released_to, freeDays: r.free_days,
      version: Number(r.version ?? 1), status: r.status, issuedAt: r.issued_at, voidedAt: r.voided_at, voidReason: r.void_reason })),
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

/** What the team does next, from the worked-out status. */
export function nextStepFor(status: string, direction: string, s: KlBookingStatus | undefined, qty: number): string {
  switch (status) {
    case 'Booked': return direction === 'Import' ? 'Attach boxes from the manifest' : 'Issue CRO to depot'
    case 'CRO issued': return s && qty > 0 && s.allocated < qty ? `Allocate boxes (${s.allocated} of ${qty})` : 'Wait for empty pick-up'
    case 'Empty out': return s && qty > 0 ? `Chase gate-in (${s.atPort} of ${qty} at port)` : 'Chase gate-in'
    case 'Gated in': return 'Approve the HBL draft'
    case 'BL approved': return 'Load on vessel'
    case 'Sailed': return direction === 'Import' ? 'Send arrival notice' : 'Send pre-alert to agent'
    case 'BL released': return 'Wait for arrival'
    case 'Arrived': return direction === 'Import' ? 'Issue DO' : 'Agent delivers'
    case 'Delivered': return 'Chase empty return'
    case 'Empty returned': return 'Invoice and close'
    case 'Closed': return 'Nothing left'
    case 'Hold': return 'Admin: release the hold'
    case 'Cancelled': return '—'
    default: return '—'
  }
}
