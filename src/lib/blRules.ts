/**
 * Final decisions (15 Dec): BL check rules (Settings > Documents > BL check rules, table bl_check_rules, SQL 1140) and the
 * automatic fill of Container info from an HBL and MBL that agree.
 */
import { supabase } from './supabaseClient'
import { DEFAULT_RULES, containerAgreement, type Agreement, type BlRule } from './blCompare'
import type { BlRead } from './blParse'
import { shownNo } from './containerSlots'

export const NEEDS_1140 = 'The BL check rules can be changed once the database update for them (SQL 1140) is applied. Until then the default rules are used.'

/** The company's rules; the defaults when the table is missing (SQL 1140 not applied) or has no rows. */
export async function loadBlRules(): Promise<{ rules: BlRule[]; stored: boolean }> {
  const { data, error } = await supabase.from('bl_check_rules').select('id, label, kind, applies_to, booking_type, field, value, active, sort').order('sort').order('label')
  if (error || !data || data.length === 0) return { rules: DEFAULT_RULES, stored: !error }
  return { rules: data as BlRule[], stored: true }
}

/** Same container type whatever way it is printed: 40HC = 40'HC = 40 HQ = 45G1; 20GP = 20DV = 20' DC = 22G1. */
const ctypeKey = (v: string | null | undefined) => {
  const t = String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace('HIGHCUBE', 'HC').replace('HQ', 'HC').replace(/(DV|DC|STD|ST|DRY)$/, 'GP')
  return ({ '22G1': '20GP', '42G1': '40GP', '45G1': '40HC', '22R1': '20RF', '45R1': '40RH', '42R1': '40RF' } as Record<string, string>)[t] ?? t.replace(/^40RFHC$/, '40RH')
}
export function sameCType(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!ctypeKey(a) && ctypeKey(a) === ctypeKey(b)
}
/** The Container info code for a type printed on a BL (40'HC -> 40HC), or null when it is not one of the usual codes. */
export function ctypeCode(v: string | null | undefined): string | null {
  const k = ctypeKey(v)
  return ['20GP', '40GP', '40HC', '20RF', '40RF', '40RH', '20OT', '40OT', '20FR', '40FR', '20TK'].includes(k) ? k : null
}

interface Row { id: string; container_no: string | null; size_type: string | null; seal_no: string | null; packages: string | null; net_weight_kg: number | null; gross_weight_kg: number | null }
export interface FillResult { filled: string[]; updated: string[]; held: Agreement[]; error: string | null }
const kg = (v: string | null | undefined) => { const n = Number(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) && n > 0 ? n : null }

/**
 * When both the HBL and the MBL have been read: every container that is on both and agrees (seal, type, packages, weights where both print
 * them, and a valid check digit) goes into Container info. A container already listed gets only its empty seal, packages and weights;
 * a new one takes a blank row (of the same type when there is one) or is added. A container that differs, or is on one BL only, is held and
 * reported, and nothing is written for it. Nothing already typed is overwritten.
 */
export async function fillContainersFromBls(ffId: string, hbl: BlRead, mbl: BlRead, dryRun = false): Promise<FillResult> {
  const ag = containerAgreement(hbl, mbl)
  const held = ag.filter((a) => !a.both || a.diffs.length > 0 || !a.merged.valid)
  const ok = ag.filter((a) => !held.includes(a))
  const out: FillResult = { filled: [], updated: [], held, error: null }
  if (!ok.length) return out
  const { data, error } = await supabase.from('ff_containers').select('id, container_no, size_type, seal_no, packages, net_weight_kg, gross_weight_kg').eq('ff_shipment_id', ffId).order('created_at')
  if (error) return { ...out, error: error.message }
  const rows = (data as Row[] | null) ?? []
  const blanks = rows.filter((r) => !shownNo(r.container_no))
  for (const a of ok) {
    const c = a.merged
    const mine = rows.find((r) => (shownNo(r.container_no) ?? '').replace(/\s+/g, '').toUpperCase() === a.no)
    const patch: Record<string, unknown> = {}
    if (mine) {
      if (!mine.seal_no && c.seal) patch.seal_no = c.seal
      if (!mine.packages && c.packages) patch.packages = c.packages
      if (mine.gross_weight_kg == null && kg(c.gross_kg) != null) patch.gross_weight_kg = kg(c.gross_kg)
      if (mine.net_weight_kg == null && kg(c.net_kg) != null) patch.net_weight_kg = kg(c.net_kg)
      if (!mine.size_type && ctypeCode(c.type)) patch.size_type = ctypeCode(c.type)
      if (!Object.keys(patch).length) continue
      if (!dryRun) { const r = await supabase.from('ff_containers').update(patch).eq('id', mine.id); if (r.error) return { ...out, error: r.error.message } }
      out.updated.push(a.no)
      continue
    }
    const fill = { container_no: a.no, ...(c.seal ? { seal_no: c.seal } : {}), ...(c.packages ? { packages: c.packages } : {}), ...(kg(c.gross_kg) != null ? { gross_weight_kg: kg(c.gross_kg) } : {}), ...(kg(c.net_kg) != null ? { net_weight_kg: kg(c.net_kg) } : {}) }
    const i = blanks.findIndex((b) => sameCType(b.size_type, c.type))
    const slot = blanks.splice(i >= 0 ? i : 0, blanks.length ? 1 : 0)[0]
    const type = !slot?.size_type && ctypeCode(c.type) ? { size_type: ctypeCode(c.type) } : {}
    if (!dryRun) {
      const r = slot ? await supabase.from('ff_containers').update({ ...fill, ...type }).eq('id', slot.id) : await supabase.from('ff_containers').insert({ ff_shipment_id: ffId, ...fill, ...type })
      if (r.error) return { ...out, error: r.error.message }
    }
    out.filled.push(a.no)
  }
  return out
}
