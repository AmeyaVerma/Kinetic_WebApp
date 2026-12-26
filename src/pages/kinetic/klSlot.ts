import { supabase } from '../../lib/supabaseClient'
import { hideRecord, hidingOn } from '../../lib/removed'
import { isMissing } from './KlState'
import type { KlSlotRow } from './klSlotRules'

/** Slot cost data (SQL 2510). Before 2510 runs every call answers `missing: true` and the screens say so. Admin only. */

export interface KlSlotRate {
  id: string; slotPartner: string; pol: string | null; pod: string | null; boxType: string | null
  rate: number; currency: string; validFrom: string | null; validTo: string | null; note: string | null; active: boolean
}
const RATE_COLS = 'id, slot_partner, pol, pod, box_type, rate, currency, valid_from, valid_to, note, active'
type RateRow = { id: string; slot_partner: string; pol: string | null; pod: string | null; box_type: string | null; rate: number; currency: string; valid_from: string | null; valid_to: string | null; note: string | null; active: boolean }
const toRate = (r: RateRow): KlSlotRate => ({ id: r.id, slotPartner: r.slot_partner, pol: r.pol, pod: r.pod, boxType: r.box_type, rate: Number(r.rate), currency: r.currency, validFrom: r.valid_from, validTo: r.valid_to, note: r.note, active: r.active })

export async function loadSlotRates(): Promise<{ rates: KlSlotRate[]; missing: boolean; error: string | null }> {
  const { data, error } = await supabase.from('kl_slot_rates').select(RATE_COLS).order('pol').order('pod').order('box_type')
  if (isMissing(error)) return { rates: [], missing: true, error: null }
  return { rates: ((data ?? []) as RateRow[]).map(toRate), missing: false, error: error?.message ?? null }
}

export async function saveSlotRate(r: Omit<KlSlotRate, 'id'> & { id?: string }): Promise<string | null> {
  const row = { slot_partner: r.slotPartner.trim(), pol: r.pol?.trim() || null, pod: r.pod?.trim() || null, box_type: r.boxType?.trim().toUpperCase() || null,
    rate: r.rate, currency: r.currency, valid_from: r.validFrom || null, valid_to: r.validTo || null, note: r.note?.trim() || null, active: r.active }
  const { error } = r.id ? await supabase.from('kl_slot_rates').update(row).eq('id', r.id) : await supabase.from('kl_slot_rates').insert(row)
  return error ? error.message : null
}

export async function deleteSlotRate(id: string, why = ''): Promise<string | null> {
  if (hidingOn()) return hideRecord('slot_rate', id, why) // C8
  const { error } = await supabase.from('kl_slot_rates').delete().eq('id', id)
  return error ? error.message : null
}

export async function loadBookingSlots(bookingId: string): Promise<{ rows: KlSlotRow[]; missing: boolean; error: string | null }> {
  const { data, error } = await supabase.from('kl_booking_slot_costs').select('box_type, boxes, rate, currency, slot_partner, rate_id').eq('booking_id', bookingId).order('box_type')
  if (isMissing(error)) return { rows: [], missing: true, error: null }
  type R = { box_type: string; boxes: number; rate: number; currency: string; slot_partner: string | null; rate_id: string | null }
  return { missing: false, error: error?.message ?? null,
    rows: ((data ?? []) as R[]).map((r) => ({ boxType: r.box_type, boxes: Number(r.boxes), rate: Number(r.rate), currency: r.currency, slotPartner: r.slot_partner ?? '', rateId: r.rate_id })) }
}

export async function matchSlotRate(bookingId: string, boxType: string): Promise<KlSlotRate | null> {
  const { data, error } = await supabase.rpc('kl_slot_rate_match', { p_booking: bookingId, p_box_type: boxType })
  if (error) return null
  const r = ((data ?? []) as { rate_id: string; slot_partner: string; rate: number; currency: string; pol: string | null; pod: string | null; box_type: string | null }[])[0]
  return r ? { id: r.rate_id, slotPartner: r.slot_partner, rate: Number(r.rate), currency: r.currency, pol: r.pol, pod: r.pod, boxType: r.box_type, validFrom: null, validTo: null, note: null, active: true } : null
}

/** Saves the booking's slot rows; the database writes the matching buy lines in the same step. */
export async function saveBookingSlots(bookingId: string, rows: KlSlotRow[]): Promise<string | null> {
  const p = rows.filter((r) => r.boxes > 0).map((r) => ({ box_type: r.boxType, boxes: r.boxes, rate: r.rate, currency: r.currency, slot_partner: r.slotPartner, rate_id: r.rateId }))
  const { error } = await supabase.rpc('kl_set_booking_slot_costs', { p_booking: bookingId, p_rows: p })
  return error ? error.message : null
}

/** Which of these bookings have a slot cost saved (for the NVOCC list's "no slot cost" mark). */
export async function bookingsWithSlot(ids: string[]): Promise<{ has: Set<string>; missing: boolean }> {
  if (!ids.length) return { has: new Set(), missing: false }
  const { data, error } = await supabase.from('kl_booking_slot_costs').select('booking_id').in('booking_id', ids)
  if (isMissing(error)) return { has: new Set(), missing: true }
  return { has: new Set(((data ?? []) as { booking_id: string }[]).map((r) => r.booking_id)), missing: false }
}
