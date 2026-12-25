import { supabase } from '../../lib/supabaseClient'
import { isMissing } from './KlState'
import type { Rollover, RollInput } from './klRolloverRules'
export * from './klRolloverRules'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toRoll = (r: any): Rollover => ({
  id: r.id, bookingId: r.booking_id, legIndex: r.leg_index ?? 0, atKind: r.at_kind, atPort: r.at_port ?? null,
  oldVessel: r.old_vessel ?? null, oldVoyage: r.old_voyage ?? null, oldEta: r.old_eta ?? null,
  newVessel: r.new_vessel, newVoyage: r.new_voyage ?? null, newEtd: r.new_etd ?? null, newEta: r.new_eta ?? null,
  reasonGroup: r.reason_group, reason: r.reason, comment: r.comment ?? null, daysAdded: r.days_added ?? null,
  direction: r.direction ?? null, shippingLine: r.shipping_line ?? null, agentId: r.agent_id ?? null,
  rolledOn: r.rolled_on, byName: r.created_by_name ?? null,
})

export interface RollLoad { rows: Rollover[]; missing: boolean; error: string | null }

/** One booking's roll-overs, oldest first. `missing` when SQL 1710 is not applied yet. */
export async function loadRollovers(bookingId: string): Promise<RollLoad> {
  const { data, error } = await supabase.from('kl_rollovers').select('*').eq('booking_id', bookingId).order('created_at', { ascending: true })
  if (isMissing(error)) return { rows: [], missing: true, error: null }
  return { rows: (data ?? []).map(toRoll), missing: false, error: error ? error.message : null }
}

/** Every roll-over of the company (the report). RLS keeps it to the caller's own company and NVOCC readers. */
export async function loadAllRollovers(): Promise<RollLoad & { refs: Map<string, string> }> {
  const { data, error } = await supabase.from('kl_rollovers').select('*, bookings(booking_ref)').order('rolled_on', { ascending: false }).limit(5000)
  if (isMissing(error)) return { rows: [], refs: new Map(), missing: true, error: null }
  const rows = (data ?? []) as { id: string; bookings?: { booking_ref?: string } | null }[]
  return {
    rows: rows.map(toRoll),
    refs: new Map(rows.map((r) => [r.id, r.bookings?.booking_ref ?? ''])),
    missing: false,
    error: error ? error.message : null,
  }
}

export async function rollOver(f: RollInput): Promise<{ ok: boolean; error: string | null }> {
  const { error } = await supabase.rpc('kl_roll_over', {
    p_booking: f.bookingId, p_leg_index: f.legIndex, p_at_kind: f.atKind, p_at_port: f.atPort,
    p_new_vessel: f.newVessel, p_new_voyage: f.newVoyage, p_new_vessel_id: f.newVesselId, p_new_etd: f.newEtd, p_new_eta: f.newEta,
    p_reason_group: f.reasonGroup, p_reason: f.reason, p_comment: f.comment, p_by_name: f.byName,
  })
  if (isMissing(error)) return { ok: false, error: 'Roll-over is not switched on in the database yet (SQL 1710).' }
  return { ok: !error, error: error ? error.message : null }
}

