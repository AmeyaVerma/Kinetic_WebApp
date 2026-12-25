import { supabase } from './supabaseClient'

/**
 * RKS change 7 (19 Dec, SQL 1570): roll-overs at POL and at a transhipment port. One row per roll-over in ff_rollovers; every
 * roll-over is kept. Written only through ff_roll_over (it also switches the booking to the new vessel and ETA).
 */
export type RollWhere = 'POL' | 'TS'
export type RollGroup = 'Customer' | 'Line/Agent'
export type RollReason = 'cargo_docs_late' | 'customs_hold' | 'space' | 'overbooking' | 'port_omission' | 'no_equipment'

export const ROLL_REASONS: { key: RollReason; label: string; group: RollGroup }[] = [
  { key: 'cargo_docs_late', label: 'Cargo or documents late', group: 'Customer' },
  { key: 'customs_hold', label: 'Customs hold', group: 'Customer' },
  { key: 'space', label: 'No space', group: 'Line/Agent' },
  { key: 'overbooking', label: 'Overbooking', group: 'Line/Agent' },
  { key: 'port_omission', label: 'Port omission', group: 'Line/Agent' },
  { key: 'no_equipment', label: 'No equipment', group: 'Line/Agent' },
]
/** 1997 (Ameya 19 Dec): who is at fault for the roll-over, chosen on every roll-over (Lifecycle and Shipment details). */
export type RollFault = 'agent' | 'line' | 'customer' | 'forwarder'
export const AT_FAULT: { key: RollFault; label: string }[] = [
  { key: 'agent', label: 'Agent' },
  { key: 'line', label: 'Line' },
  { key: 'customer', label: 'Customer' },
  { key: 'forwarder', label: 'Forwarder' },
]
/** Roll-overs saved before 1997 have no at-fault party. */
export const faultLabel = (f: string | null | undefined) => (f ? AT_FAULT.find((x) => x.key === f)?.label ?? f : 'not set')
export const reasonLabel = (r: string) => ROLL_REASONS.find((x) => x.key === r)?.label ?? r
export const whereLabel = (w: string, port: string | null) => (w === 'POL' ? `POL${port ? ` ${port}` : ''}` : `transhipment${port ? ` at ${port}` : ''}`)

export interface Rollover {
  id: string
  ff_shipment_id: string
  at_where: RollWhere
  port_name: string | null
  tranship_id: string | null
  old_vessel: string | null
  old_voyage: string | null
  old_eta: string | null
  new_vessel: string
  new_voyage: string | null
  new_etd: string | null
  new_eta: string
  days_added: number | null
  reason_group: RollGroup
  reason: RollReason
  /** null on roll-overs saved before 1997, and before 1997 is applied */
  at_fault?: RollFault | null
  comment: string | null
  booking_type: string | null
  agent_name: string | null
  line_name: string | null
  rolled_at: string
  rolled_by_name: string | null
}

const COLS = 'id, ff_shipment_id, at_where, port_name, tranship_id, old_vessel, old_voyage, old_eta, new_vessel, new_voyage, new_etd, new_eta, days_added, reason_group, reason, comment, booking_type, agent_name, line_name, rolled_at, rolled_by_name'

/** One booking's roll-overs, oldest first. An empty list when the table is not there yet (before 1570). Before 1997 there is no
 *  at_fault column: read without it. */
export async function loadRollovers(ffId: string): Promise<Rollover[]> {
  const q = (cols: string) => supabase.from('ff_rollovers').select(cols).eq('ff_shipment_id', ffId).order('rolled_at')
  let { data, error } = await q(`${COLS}, at_fault`)
  if (error) ({ data, error } = await q(COLS))
  if (error) return []
  return (data as unknown as Rollover[] | null) ?? []
}

/** Every roll-over this company can read, newest first (for Reports). */
export async function loadAllRollovers(): Promise<Rollover[]> {
  const out: Rollover[] = []
  let cols = `${COLS}, at_fault`
  for (let from = 0; ; from += 1000) {
    let { data, error } = await supabase.from('ff_rollovers').select(cols).order('rolled_at', { ascending: false }).range(from, from + 999)
    if (error && from === 0 && cols !== COLS) { // before 1997: no at_fault column yet
      cols = COLS
      ;({ data, error } = await supabase.from('ff_rollovers').select(cols).order('rolled_at', { ascending: false }).range(from, from + 999))
    }
    if (error) throw new Error(error.message)
    const rows = (data as unknown as Rollover[] | null) ?? []
    out.push(...rows)
    if (rows.length < 1000) break
  }
  return out
}

export interface RollInput {
  ffId: string; where: RollWhere; transhipId?: string | null; port?: string
  oldVessel?: string; oldVoyage?: string
  newVessel: string; newVoyage?: string; newEtd?: string; newEta: string
  reason: RollReason; atFault: RollFault; comment?: string
}

export async function rollOver(i: RollInput): Promise<string | null> {
  const { error } = await supabase.rpc('ff_roll_over', {
    p_ff: i.ffId, p_where: i.where, p_tranship: i.transhipId ?? null, p_port: i.port?.trim() || null,
    p_old_vessel: i.oldVessel?.trim() || null, p_old_voyage: i.oldVoyage?.trim() || null,
    p_new_vessel: i.newVessel.trim(), p_new_voyage: i.newVoyage?.trim() || null,
    p_new_etd: i.newEtd || null, p_new_eta: i.newEta, p_reason: i.reason, p_comment: i.comment?.trim() || null,
    p_at_fault: i.atFault,
  })
  return error ? error.message : null
}
