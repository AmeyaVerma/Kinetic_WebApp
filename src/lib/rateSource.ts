import { supabase } from './supabaseClient'

export interface Lane {
  mode?: string | null
  origin?: string | null
  destination?: string | null
}
export interface RateHit {
  rate: number
  currency: string
  validTo: string | null
}

/**
 * The sell rate card that matches an item on a lane and date (REQ-172): side Sell, the lane (a card with no lane matches
 * any), the mode, the charge (by item name or code) and a validity window that has started. A card whose window has ENDED
 * is still returned, so the line can show its date and an expiry warning; it never blocks the invoice.
 */
export async function findRateCard(item: { name: string; code: string }, lane: Lane, onDate: string): Promise<RateHit | null> {
  const { data } = await supabase
    .from('rate_cards')
    .select('rate, currency, valid_from, valid_to, mode, origin, destination, charge_code')
    .eq('side', 'sell')
    .eq('active', true)
    .lte('valid_from', onDate)
    .or(`charge_code.ilike.${item.name.replace(/[,%]/g, ' ')},charge_code.ilike.${item.code}`)
    .order('valid_to', { ascending: false, nullsFirst: true })
    .limit(10)
  const lc = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()
  const hit = ((data as { rate: number; currency: string; valid_to: string | null; mode: string | null; origin: string | null; destination: string | null }[]) ?? []).find(
    (r) => (!r.mode || !lane.mode || lc(r.mode) === lc(lane.mode)) && (!r.origin || !lane.origin || lc(r.origin) === lc(lane.origin)) && (!r.destination || !lane.destination || lc(r.destination) === lc(lane.destination)),
  )
  return hit ? { rate: Number(hit.rate), currency: hit.currency, validTo: hit.valid_to } : null
}

/** A line whose rate card has ended on or before the invoice date. */
export const isExpired = (validTo: string | null | undefined, onDate: string) => !!validTo && validTo < onDate
