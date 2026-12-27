import { supabase } from './supabaseClient'
import { parseBl, type BlRead, type Line } from './blParse'
import { kg } from './blSyncPlan'

/**
 * The line's Master BL on an NVOCC booking (SQL 4001): what it prints goes into the booking's EMPTY fields, never over a value, and is written down before and after (nv_bl_fills).
 * Only from a file with its own text: a scan is read by OCR, which mistakes letters, so a scan fills nothing.
 */
const NAMES: Record<string, string> = { mbl_no: 'MBL number', mbl_date: 'MBL date', vessel_name: 'vessel', voyage_no: 'voyage', pol: 'POL', pod: 'POD', packages: 'packages', package_type: 'package type', gross_weight_kg: 'gross weight', net_weight_kg: 'net weight', commodity: 'commodity', hs_code: 'HS code' }
export function patchOf(r: BlRead): Record<string, string> {
  const out: Record<string, string> = {}, put = (k: string, v: string | number | null | undefined) => { if (v !== null && v !== undefined && String(v).trim()) out[k] = String(v).trim() }
  put('mbl_no', r.bl_no); put('vessel_name', r.vessel); put('voyage_no', r.voyage); put('pol', r.pol); put('pod', r.pod)
  const n = /^\s*([\d,]+)\s*([A-Za-z ]{3,30})?\s*$/.exec(String(r.packages ?? ''))
  if (n) { put('packages', n[1]!.replace(/,/g, '')); put('package_type', n[2]) }
  put('gross_weight_kg', kg(r.gross_weight_kg)); put('net_weight_kg', kg(r.net_weight_kg)); put('commodity', r.commodity); put('hs_code', r.hs_code); if (r.package_type) put('package_type', r.package_type)
  return out
}
export async function fillFromRead(docId: string, read: BlRead): Promise<string | null> {
  const p = patchOf(read)
  if (!Object.keys(p).length || !p.mbl_no) return null
  const { data, error } = await supabase.rpc('nv_bl_fill', { p_doc: docId, p_patch: p })
  if (error) return null
  const w = Object.keys((data as { written?: Record<string, string> } | null)?.written ?? {})
  return w.length ? `Filled on the booking: ${w.map((k) => NAMES[k] ?? k).join(', ')}` : null
}
export const fillFromLineMbl = async (docId: string, lines: Line[], method: 'text' | 'ocr', mbl: string | null) => (method === 'ocr' ? null : fillFromRead(docId, parseBl(lines, {}, { blNo: mbl }).read))
