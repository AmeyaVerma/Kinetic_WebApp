import { supabase } from './supabaseClient'
import { uploadStepFiles } from './ffDocs'

/**
 * RKS change 11 (19 Dec, SQL 1590): BL pending. Siddharth: "whoever hasnt surrender/released their bl or submitted, will be shown to us
 * as a list". Export: HBL/MBL issued, not surrendered, telexed or seaway released. Import: consignee OBL not handed in or the line's MBL
 * not released. The list is read from the lifecycle (rks_bl_pending): a row drops when its BL step is ticked.
 */

/** The step's choice, as the lifecycle keeps it (Original = OBL, SWB = Seaway). */
export type BlChoice = 'Original' | 'Telex' | 'SWB'
export const BL_CHOICES: { value: BlChoice; label: string }[] = [
  { value: 'Original', label: 'OBL' }, { value: 'Telex', label: 'Telex' }, { value: 'SWB', label: 'Seaway' },
]

/**
 * Release type (Ameya, 19 Dec: "inside the booking documents, add a Release type option with Original, Seaway, Telex"). It is the
 * same stored value as the BL step's choice above (ff_step_dates.choice on exp_bl_released / imp_obl_received), so the Documents
 * tab, the lifecycle step and the BL pending list always agree. No new column.
 */
export const RELEASE_TYPES: { value: BlChoice; label: string }[] = [
  { value: 'Original', label: 'Original' }, { value: 'SWB', label: 'Seaway' }, { value: 'Telex', label: 'Telex' },
]
export const releaseLabel = (c: BlChoice | null | undefined): string | null => RELEASE_TYPES.find((r) => r.value === c)?.label ?? null
/** The line under the BL pending status: "Seaway BL not handed in". None when no release type is set. */
export const releaseLine = (c: BlChoice | null | undefined): string | null => { const l = releaseLabel(c); return l ? `${l} BL not handed in` : null }
/** The BL step that holds the release type for this booking. */
export const releaseStep = (type: 'Import' | 'Export' | null | undefined) => (type === 'Export' ? 'exp_bl_released' : 'imp_obl_received')

export async function loadReleaseType(ffId: string, type: 'Import' | 'Export' | null | undefined): Promise<BlChoice | null> {
  const { data } = await supabase.from('ff_step_dates').select('choice').eq('ff_shipment_id', ffId).eq('step_code', releaseStep(type)).maybeSingle()
  const c = (data as { choice: string | null } | null)?.choice
  return c === 'Original' || c === 'Telex' || c === 'SWB' ? c : null
}

export interface BlPendingRow {
  ff_id: string
  ref: string
  booking_type: 'Import' | 'Export'
  customer: string
  hbl_no: string | null
  mbl_no: string | null
  bl_choice: BlChoice | null
  bl_type: string
  status: string
  eta_pod: string | null
  arrived: boolean
  pending_since: string | null
  days_pending: number
  red: boolean
  red_reason: string | null
  step_code: string
  on_hold: boolean
}

export async function loadBlPending(): Promise<{ rows: BlPendingRow[]; error: string | null }> {
  const { data, error } = await supabase.rpc('rks_bl_pending')
  if (error) return { rows: [], error: error.message }
  return { rows: (data as BlPendingRow[] | null) ?? [], error: null }
}

/** What marking the row does, in the words the list uses: Surrendered (export OBL), OBL received (import OBL), Released (Telex or Seaway). */
export function markLabel(type: 'Import' | 'Export', choice: BlChoice | null): string {
  if (choice === 'Telex' || choice === 'SWB') return 'Released'
  return type === 'Export' ? 'Surrendered' : 'OBL received'
}

/** The file asked for when marking: the surrender copy (export) or the OBL scan (import); the release message for Telex or Seaway. */
export function fileLabel(type: 'Import' | 'Export', choice: BlChoice | null): string {
  if (choice === 'Telex' || choice === 'SWB') return type === 'Export' ? 'Release confirmation (optional)' : 'Line release (optional)'
  return type === 'Export' ? 'Surrender copy' : 'OBL scan'
}

/** The file is required for an OBL (surrender copy or OBL scan); for Telex or Seaway it is optional. */
export const fileNeeded = (choice: BlChoice | null) => choice !== 'Telex' && choice !== 'SWB'

export async function setBlType(ffId: string, choice: BlChoice): Promise<string | null> {
  const { error } = await supabase.rpc('rks_bl_pending_set_type', { p_ff: ffId, p_choice: choice })
  return error?.message ?? null
}

/** Uploads the file onto the BL step of the lifecycle, then saves the type and ticks the step with the date. */
export async function markBl(row: Pick<BlPendingRow, 'ff_id' | 'step_code'>, choice: BlChoice, date: string, files: File[], note?: string): Promise<string | null> {
  if (files.length) {
    const up = await uploadStepFiles(row.ff_id, row.step_code, files)
    if (up) return up
  }
  const { error } = await supabase.rpc('rks_bl_pending_mark', { p_ff: row.ff_id, p_choice: choice, p_date: date, p_note: note?.trim() || null })
  return error?.message ?? null
}
