import { supabase } from './supabaseClient'

/**
 * Release BL / on hold (Ameya, 19 Dec, SQL 2130): "a card ... on how many release bls left to come/ shipment on hold by agent for
 * shipments which have arrived at pod, when we click on the card it should show the bookings".
 * Arrived RKS sea imports that still wait on their release BL, read by rks_release_hold(). A booking is "On hold by agent" while its
 * lifecycle step "Shipment on hold by agent" (imp_agent_hold) is ticked. A row drops once "Release BL received", "DO received" or
 * "DO release to CHA" is ticked; unticking the hold step only moves it back to "Release BL to come".
 */
export interface ReleaseHoldRow {
  ff_id: string
  ref: string
  customer: string
  hbl_no: string | null
  mbl_no: string | null
  bl_choice: 'Original' | 'Telex' | 'SWB' | null
  eta_pod: string | null
  arrived_on: string
  days_since_arrival: number
  agent_hold: boolean
  hold_since: string | null
  hold_note: string | null
  hold_by: string | null
  status: 'On hold by agent' | 'Release BL to come'
}

export async function loadReleaseHold(): Promise<{ rows: ReleaseHoldRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc('rks_release_hold')
  if (error) return { rows: [], error: error.message }
  return { rows: (data as ReleaseHoldRow[] | null) ?? [], error: null }
}

/** The Home card's figures: every row, and how many of them the agent is holding. */
export const releaseHoldCounts = (rows: ReleaseHoldRow[]) => ({ n: rows.length, hold: rows.filter((r) => r.agent_hold).length })

/** The card's note: "3 on hold by agent · 6 release BL to come", or the one that applies. */
export function releaseHoldNote(c: { n: number; hold: number }): string {
  if (!c.n) return 'Every arrived import has its release BL'
  const toCome = c.n - c.hold
  return [c.hold ? `${c.hold} on hold by agent` : '', toCome ? `${toCome} release BL to come` : ''].filter(Boolean).join(' · ')
}
