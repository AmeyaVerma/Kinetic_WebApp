import { supabase } from './supabaseClient'
import { readAll } from './readAll'
import { isoFromTyped } from './ffDocs'
import { addDaysIso, type HomeData, type HomeBooking, type HomeContainer } from './kpi'

/**
 * The rows behind every number on the RKS Home (Phase 8). One query per kind of row, all run together, then every figure is
 * counted from these rows by the definitions in kpi.ts. Test bookings and deleted bookings are left out here, once. Nothing
 * selected here is money: no amount, rate or currency column is read.
 */
export async function loadHomeData(): Promise<HomeData> {
  const [ship, cont, docs, can, steps, exc, track] = await Promise.all([
    // every page of each list (stability check 20 Dec): one request stops at 1000 rows whatever .limit() asks for
    readAll((from, to) => supabase.from('ff_shipments')
      .select('id, ref, booking_type, port_of_loading, origin, destination, line_name, number_of_containers, lc_stage, lc_closed, lc_last_at, created_at, pod_eta, pol_etd')
      .eq('is_test', false).is('deleted_at', null).order('id').range(from, to)),
    readAll((from, to) => supabase.from('ff_containers').select('id, ff_shipment_id, size_type').order('id').range(from, to)),
    readAll((from, to) => supabase.from('ff_doc_files').select('id, ff_shipment_id, slot').is('deleted_at', null).in('slot', ['MBL', 'HBL', 'DO', 'CAN']).order('id').range(from, to)),
    readAll((from, to) => supabase.from('ff_doc_files').select('id, ff_shipment_id, revision, payload').is('deleted_at', null).eq('slot', 'CAN').eq('kind', 'issued').order('revision', { ascending: false }).order('id').range(from, to)),
    supabase.from('lifecycle_steps').select('direction, seq, name, code').eq('active', true),
    readAll((from, to) => supabase.from('ff_exceptions').select('id, ff_shipment_id').is('closed_at', null).order('id').range(from, to)),
    // the free-day tracker (E1.8): discharge date plus free days, for a booking whose empties are not back yet
    supabase.rpc('rks_detention_tracker', { p_include_test: false }),
  ])
  const bookings: HomeBooking[] = ((ship.data as Record<string, unknown>[]) ?? []).map((r) => ({
    id: String(r.id), ref: String(r.ref ?? ''), type: r.booking_type === 'Import' ? 'Import' : r.booking_type === 'Export' ? 'Export' : '',
    pol: String(r.port_of_loading ?? r.origin ?? ''), pod: String(r.destination ?? ''), line: String(r.line_name ?? ''),
    stage: String(r.lc_stage ?? ''), closed: !!r.lc_closed, created: String(r.created_at ?? ''), podEta: (r.pod_eta as string | null) ?? null, polEtd: (r.pol_etd as string | null) ?? null,
    lastAt: (r.lc_last_at as string | null) ?? null, containers: parseInt(String(r.number_of_containers ?? '0'), 10) || 0,
  }))
  const ids = new Set(bookings.map((b) => b.id))
  // a booking's containers are its container rows; the typed number is only the fallback
  const rowCount = new Map<string, number>()
  for (const c of (cont.data as { ff_shipment_id: string }[]) ?? []) rowCount.set(c.ff_shipment_id, (rowCount.get(c.ff_shipment_id) ?? 0) + 1)
  for (const b of bookings) b.containers = rowCount.get(b.id) ?? b.containers
  const containers: HomeContainer[] = ((cont.data as { ff_shipment_id: string; size_type: string | null }[]) ?? [])
    .filter((c) => ids.has(c.ff_shipment_id)).map((c) => ({ shipmentId: c.ff_shipment_id, size: c.size_type ?? '' }))
  const slots = new Map<string, Set<string>>()
  for (const f of (docs.data as { ff_shipment_id: string; slot: string }[]) ?? []) {
    if (!ids.has(f.ff_shipment_id)) continue
    if (!slots.has(f.ff_shipment_id)) slots.set(f.ff_shipment_id, new Set())
    slots.get(f.ff_shipment_id)!.add(f.slot)
  }
  const freeEnds = new Map<string, string>()
  for (const f of (can.data as { ff_shipment_id: string; payload: Record<string, unknown> | null }[]) ?? []) {
    if (!ids.has(f.ff_shipment_id) || freeEnds.has(f.ff_shipment_id) || !f.payload) continue // the latest revision comes first
    const p = f.payload
    const n = Number(p.free_days_n)
    const end = p.discharge_iso && Number.isFinite(n) && String(p.free_days_n ?? '') !== '' ? addDaysIso(String(p.discharge_iso), n - 1) : isoFromTyped(String(p.free_time_ends ?? ''))
    if (end) freeEnds.set(f.ff_shipment_id, end)
  }
  // the tracker's date wins over the one printed on the CAN; the CAN is the fallback for a booking the lifecycle has not reached
  for (const t of ((track.data as { ff_id: string; free_ends_on: string | null; returned_on: string | null }[] | null) ?? [])) {
    if (ids.has(t.ff_id) && t.free_ends_on && !t.returned_on) freeEnds.set(t.ff_id, t.free_ends_on)
  }
  const exceptionIds = new Set(((exc.data as { ff_shipment_id: string }[]) ?? []).map((e) => e.ff_shipment_id).filter((id) => ids.has(id)))
  return { bookings, containers, slots, freeEnds, exceptionIds, steps: ((steps.data as { direction: string; seq: number; name: string; code?: string | null }[]) ?? []) }
}
