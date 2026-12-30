/**
 * Final decisions (15 Dec): BL check rules (Settings > Documents > BL check rules, table bl_check_rules, SQL 1140) and the
 * automatic fill of Container info from an HBL and MBL that agree.
 */
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { companyKindOf } from './companyKind'
import { defaultRulesFor, sameCType, type BlRule } from './blCompare'
import { containerFillOps, containersOnBoth, ctypeCode, type BoxRow } from './blPair'

export { sameCType }
import type { BlRead } from './blParse'
import { saveContainer, shownNo } from './containerSlots'

export const NEEDS_1140 = 'The BL check rules can be changed once the database update for them (SQL 1140) is applied. Until then the default rules are used.'

/** The company's rules; the defaults when the table is missing (SQL 1140 not applied) or has no rows. */
export async function loadBlRules(): Promise<{ rules: BlRule[]; stored: boolean }> {
  const { data, error } = await supabase.from('bl_check_rules').select('id, label, kind, applies_to, booking_type, field, value, active, sort').order('sort').order('label')
  if (error || !data || data.length === 0) {
    const st = useAuthStore.getState()
    return { rules: defaultRulesFor(companyKindOf(st.companies.find((c) => c.id === st.activeCompanyId)?.name)), stored: !error }
  }
  return { rules: data as BlRule[], stored: true }
}

export { ctypeCode }

export interface HeldBox { no: string; diffs: { field: string; hbl: string | null; mbl: string | null }[] }
export interface FillResult { filled: string[]; updated: string[]; held: HeldBox[]; error: string | null }

/**
 * 19 Dec (Ameya: "add containers found anywhere on both BLs"): every container whose number is printed anywhere on both documents (HBL and
 * MBL, or HBL and SI when there is no MBL) goes into Container info, with the seal, type, packages and weights both agree on (blPair.ts).
 * A container already listed gets only its empty details; a new one takes a blank row (of the same type when there is one) or is added.
 * A number on one document only is held and reported, and so is a detail the two print differently. Nothing typed is overwritten.
 */
export async function fillContainersFromBls(ffId: string, first: BlRead, second: BlRead, dryRun = false): Promise<FillResult> {
  const on = containersOnBoth(first, second)
  const held: HeldBox[] = [
    ...on.onlyFirst.map((no) => ({ no, diffs: [{ field: 'on the BL', hbl: 'yes', mbl: 'no' }] })),
    ...on.onlySecond.map((no) => ({ no, diffs: [{ field: 'on the BL', hbl: 'no', mbl: 'yes' }] })),
    ...on.both.filter((b) => b.left.length).map((b) => ({ no: b.no, diffs: b.left.map((d) => ({ field: d.field, hbl: d.first, mbl: d.second })) })),
  ]
  const out: FillResult = { filled: [], updated: [], held, error: null }
  if (!on.both.length) return out
  const { data, error } = await supabase.from('ff_containers').select('id, container_no, size_type, seal_no, packages, net_weight_kg, gross_weight_kg, tare_kg').eq('ff_shipment_id', ffId).order('created_at').order('id')
  if (error) return { ...out, error: error.message }
  const rows = ((data as BoxRow[] | null) ?? []).map((r) => ({ ...r, container_no: shownNo(r.container_no) }))
  for (const op of containerFillOps(rows, on.both)) {
    const isNew = op.kind === 'insert' || !rows.find((r) => r.id === op.id)?.container_no
    if (!dryRun) {
      const bad = op.kind === 'insert' ? (await supabase.from('ff_containers').insert({ ff_shipment_id: ffId, ...op.fill })).error?.message : await saveContainer(op.id, op.patch as Record<string, unknown>)
      if (bad) return { ...out, error: bad }
    }
    ;(isNew ? out.filled : out.updated).push(op.no)
  }
  return out
}
