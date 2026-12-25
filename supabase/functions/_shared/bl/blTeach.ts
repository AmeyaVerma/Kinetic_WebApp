// GENERATED from src/lib/blTeach.ts by scripts/bl-shared.mjs. Do not edit here.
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
import { layoutKeyOf, parseBl, weightNum, weightText, type BlContainer, type BlField, type BlRead, type Line } from './blParse.ts'

/** What a discrepancy can be taught for: a BL field, or "own" (our details box: MBL consignee, HBL delivery agent). */
export type TeachField = BlField | 'own' | 'containers'
export const TEACHABLE: TeachField[] = ['own', 'containers', 'shipper', 'consignee', 'notify_party', 'delivery_agent', 'bl_no', 'bl_date', 'vessel', 'voyage', 'pol', 'pod', 'fpod',
  'packages', 'gross_weight_kg', 'net_weight_kg', 'freight_terms', 'hs_code', 'commodity', 'package_type', 'originals', 'origin_agent']
export const TEACH_LABEL: Record<string, string> = {
  own: 'our details (name, address, mobile, mail, GST, PAN)', containers: 'container table (numbers, seals, types, packages, weights)', shipper: 'shipper', consignee: 'consignee', notify_party: 'notify party', delivery_agent: 'delivery agent',
  bl_no: 'BL number', bl_date: 'BL date', vessel: 'vessel', voyage: 'voyage', pol: 'port of loading', pod: 'port of discharge', fpod: 'final place of delivery',
  packages: 'packages', gross_weight_kg: 'gross weight', net_weight_kg: 'net weight', freight_terms: 'freight terms', hs_code: 'HS code', commodity: 'description of goods',
  package_type: 'kind of packages', originals: 'number of originals', origin_agent: 'origin agent',
}

/** A box on a page, each side as a share of the page (0 at the top left, 1 at the bottom right). */
export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface LayoutHint { id: string; slot: string; layout_key: string; layout_name: string | null; field: string; page: number; x0: number; y0: number; x1: number; y1: number; sample: string | null; created_at?: string }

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
  // 19 Dec: a container's seal, type, packages or weights (HBL against MBL "c:NO", against the booking "seal:NO"), or the containers
  if (key === 'containers' || /^(c|seal):/.test(key)) return 'containers'
  const k = key === 'gross_weight' ? 'gross_weight_kg' : key
  return (TEACHABLE as string[]).includes(k) ? (k as TeachField) : null
}

/**
 * Puts the text a person showed (or the text read at a taught place) into a read. Party fields take the first line as the name and every
 * line as the box; our details box goes into the BL's own box (MBL consignee, HBL delivery agent); numbers and terms are tidied. The text is
 * also added to the BL's whole text, so a detail printed there counts wherever the check looks for it.
 */
export function applyShown(read: BlRead, slot: 'HBL' | 'MBL', field: TeachField, text: string): BlRead {
  if (field === 'containers') return applyContainers(read, text)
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

/** Printed lines back into reader lines: cells were joined by two spaces (blParse linesFromItems), so they split there again. */
export function linesOfText(text: string): Line[] {
  return text.replace(/\r/g, '').split('\n').filter((x) => x.trim()).map((t, i) => {
    const cells = t.split(/\s{2,}/).map((c, j) => ({ x: j * 120, text: c.trim() })).filter((c) => c.text)
    return { y: -i * 12, cells, text: cells.map((c) => c.text).join('  ') }
  })
}

const tightNo = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
/**
 * 19 Dec: the container table a person showed (or the text read there). Each container read inside it replaces that container's seal,
 * type, packages and weights in the read; a container only inside it is added; containers the box did not hold stay as they were.
 */
export function applyContainers(read: BlRead, text: string): BlRead {
  const found: BlContainer[] = parseBl(linesOfText(text)).read.containers
  if (!found.length) return read
  const list = read.containers.map((c) => ({ ...c }))
  for (const f of found) {
    const i = list.findIndex((c) => tightNo(c.no) === tightNo(f.no))
    if (i < 0) { list.push(f); continue }
    const c = list[i]
    list[i] = { ...c, seal: f.seal ?? c.seal, type: f.type ?? c.type, packages: f.packages ?? c.packages, gross_kg: f.gross_kg ?? c.gross_kg, net_kg: f.net_kg ?? c.net_kg, valid: f.valid ?? c.valid }
  }
  const t = text.replace(/\r/g, '').trim()
  return { ...read, containers: list, _text: `${read._text ?? ''}\n${t}`.slice(0, 48000), _taught: [...(read._taught ?? []).filter((x) => x.field !== 'containers'), { field: 'containers', text: t.slice(0, 600) }] }
}

/**
 * 19 Dec (Ameya: "make sure the system learns this so we dont have to show it again and again"): the places kept for this BL's layout that
 * a saved read has not used yet, because the read was made before someone showed them (or the place was shown again since). Such a BL is
 * read again by itself when its booking is opened. A field a person showed by hand on this very file is left as they showed it.
 */
export function unusedHints(read: BlRead, readAt: string | null | undefined, hints: Pick<LayoutHint, 'id' | 'layout_key' | 'field' | 'created_at'>[]): string[] {
  if (!read._layout_key || read._scanned) return []
  const taught = read._taught ?? []
  const byHand = new Set(taught.filter((t) => !t.hint).map((t) => t.field))
  const used = new Set(taught.map((t) => t.hint).filter(Boolean) as string[])
  const seen = new Set(read._hints_seen ?? [])
  const at = readAt ? Date.parse(readAt) : NaN
  return hints.filter((h) => {
    if (!sameLayout(h.layout_key, read._layout_key!) || byHand.has(h.field)) return false
    const newer = !!h.created_at && !Number.isNaN(at) && Date.parse(h.created_at) > at
    return newer || (!used.has(h.id) && !seen.has(h.id))
  }).map((h) => h.id)
}
