/**
 * 19 Dec (Siddharth): "if there is a discrepancy, an option to solve it by showing the system where it exists should be there so the system
 * gets smarter at matching things".
 *
 * Pure part (runs in tests): which field a discrepancy is about, the BL layout's key (the issuer's printed heading), and how a value a person
 * showed on the page is put into the read. The browser part (pages as pictures, text inside a box, OCR of a box) is in blTeachPage.ts.
 *
 * A person drags a box around the value on the BL. That box is saved for the BL's layout (bl_layout_hints, SQL 1498), so every later HBL or
 * MBL printed the same way is read at that place first, on every booking.
 */
import { layoutKeyOf, weightNum, weightText, type BlField, type BlRead } from './blParse.ts'

/** What a discrepancy can be taught for: a BL field, or "own" (our details box: MBL consignee, HBL delivery agent). */
export type TeachField = BlField | 'own'
export const TEACHABLE: TeachField[] = ['own', 'shipper', 'consignee', 'notify_party', 'delivery_agent', 'bl_no', 'bl_date', 'vessel', 'voyage', 'pol', 'pod', 'fpod',
  'packages', 'gross_weight_kg', 'net_weight_kg', 'freight_terms', 'hs_code', 'commodity', 'package_type', 'originals', 'origin_agent']
export const TEACH_LABEL: Record<string, string> = {
  own: 'our details (name, address, mobile, mail, GST, PAN)', shipper: 'shipper', consignee: 'consignee', notify_party: 'notify party', delivery_agent: 'delivery agent',
  bl_no: 'BL number', bl_date: 'BL date', vessel: 'vessel', voyage: 'voyage', pol: 'port of loading', pod: 'port of discharge', fpod: 'final place of delivery',
  packages: 'packages', gross_weight_kg: 'gross weight', net_weight_kg: 'net weight', freight_terms: 'freight terms', hs_code: 'HS code', commodity: 'description of goods',
  package_type: 'kind of packages', originals: 'number of originals', origin_agent: 'origin agent',
}

/** A box on a page, each side as a share of the page (0 at the top left, 1 at the bottom right). */
export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface LayoutHint { id: string; slot: 'HBL' | 'MBL'; layout_key: string; layout_name: string | null; field: string; page: number; x0: number; y0: number; x1: number; y1: number; sample: string | null }

export { layoutKeyOf }

function lev(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i
    for (let j = 1; j <= b.length; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t }
  }
  return d[b.length]
}
/** The same layout: the same key, or (a scan read by OCR) nearly the same first 30 letters. */
export function sameLayout(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const x = a.slice(0, 30); const y = b.slice(0, 30)
  if (Math.min(x.length, y.length) < 12) return false
  return lev(x, y) <= Math.round(Math.max(x.length, y.length) * 0.2)
}

const BLOCK: Partial<Record<TeachField, keyof BlRead>> = { shipper: 'shipper_block', consignee: 'consignee_block', notify_party: 'notify_block', delivery_agent: 'delivery_agent_block' }

/** The field an issue of the sync plan is about (area and compare key), or null when showing a place on the BL would not help. */
export function teachFieldOf(area: string, key?: string): TeachField | null {
  if (/^(MBL consignee|HBL delivery agent)$/.test(area)) return 'own'
  const party = area.match(/^HBL (shipper|consignee|notify party)$/)
  if (party) return party[1] === 'notify party' ? 'notify_party' : (party[1] as TeachField)
  if (!key) return null
  const k = key === 'gross_weight' ? 'gross_weight_kg' : key
  return (TEACHABLE as string[]).includes(k) ? (k as TeachField) : null
}

/**
 * Puts the text a person showed (or the text read at a taught place) into a read. Party fields take the first line as the name and every
 * line as the box; our details box goes into the BL's own box (MBL consignee, HBL delivery agent); numbers and terms are tidied. The text is
 * also added to the BL's whole text, so a detail printed there counts wherever the check looks for it.
 */
export function applyShown(read: BlRead, slot: 'HBL' | 'MBL', field: TeachField, text: string): BlRead {
  const t = text.replace(/\r/g, '').split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (!t.length) return read
  const out: BlRead = { ...read, containers: read.containers }
  const one = t.join(' ')
  out._text = `${read._text ?? ''}\n${t.join('\n')}`.slice(0, 48000)
  if (field === 'own') {
    const box = slot === 'MBL' ? 'consignee_block' : 'delivery_agent_block'
    const name = slot === 'MBL' ? 'consignee' : 'delivery_agent'
    ;(out as unknown as Record<string, unknown>)[box] = t.join('\n')
    ;(out as unknown as Record<string, unknown>)[name] = t[0]
  } else if (BLOCK[field]) {
    ;(out as unknown as Record<string, unknown>)[BLOCK[field] as string] = t.join('\n')
    ;(out as unknown as Record<string, unknown>)[field] = t[0]
  } else if (field === 'gross_weight_kg' || field === 'net_weight_kg') {
    out[field] = weightText(weightNum(one)) ?? one
  } else if (field === 'packages' || field === 'originals') {
    out[field] = one.match(/\d+/)?.[0] ?? one
  } else if (field === 'freight_terms') {
    const w = one.toUpperCase().match(/\b(PREPAID|COLLECT)\b/)?.[1]
    out.freight_terms = w ? (w === 'PREPAID' ? 'Prepaid' : 'Collect') : one
  } else if (field === 'voyage') {
    out.voyage = one.split(/\s+/).reverse().find((w) => /\d/.test(w)) ?? one
  } else {
    ;(out as unknown as Record<string, unknown>)[field] = one
  }
  out._taught = [...(read._taught ?? []).filter((x) => x.field !== field), { field, text: t.join('\n').slice(0, 600) }]
  return out
}
