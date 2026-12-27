import { layoutOf, loadLayoutHints, pdfLines, readBox, type BlSource } from './blReader'
import { parseBl } from './blParse'
import { signedUrl, type DocFile } from './ffDocs'
import { supabase } from './supabaseClient'
import type { Box } from './blTeach'
import { sameLayout } from './blTeach'

import { COMPARE_FIELDS, cmpHintField, compareValueOf, type CompareField, type CompareValues } from './docCompareValues'
export { COMPARE_FIELDS, cmpHintField, compareValueOf, type CompareField, type CompareValues }

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9.]+/g, ' ').trim()
export const sameValue = (a: string, b: string) => norm(a) === norm(b)

function after(lines: string[], label: RegExp, take = 3): string {
  const i = lines.findIndex((l) => label.test(l))
  if (i < 0) return ''
  const first = lines[i].replace(new RegExp(`^.*?(${label.source})\\s*[:\\-]?`, 'i'), '').trim()
  const rest = lines.slice(i + 1, i + 1 + take).filter((l) => !/^(SHIPPER|CONSIGNEE|NOTIFY|PORT OF|VESSEL|VOYAGE|MARKS|DESCRIPTION|GROSS|NET|MEASUREMENT|FREIGHT)/i.test(l))
  return [first, ...rest].filter(Boolean).join(' ').slice(0, 300)
}

/**
 * 19 Dec (Ameya): the places a person showed on an earlier SI or HBL draft of the same layout are read first. A file whose text could not
 * be read at all (a scan) stays "check by eye" unless every field was read this way.
 */
async function withHints(file: DocFile, src: BlSource, values: CompareValues, scanned: boolean, layoutKey: string | null): Promise<{ values: CompareValues; scanned: boolean; layoutKey: string | null; shown: CompareField[] }> {
  const hints = (await loadLayoutHints(file.slot)).filter((h) => h.field.startsWith('cmp:'))
  if (!hints.length) return { values, scanned, layoutKey, shown: [] }
  let key = layoutKey
  if (!key) { try { key = (await layoutOf(src)).key } catch { key = null } }
  if (!key) return { values, scanned, layoutKey: key, shown: [] }
  const out = { ...values }
  const shown: CompareField[] = []
  const used: string[] = []
  for (const h of hints.filter((x) => sameLayout(x.layout_key, key!))) {
    const f = h.field.slice(4) as CompareField
    if (!(COMPARE_FIELDS as readonly string[]).includes(f)) continue
    const t = await readBox(src, h.page, h).catch(() => '')
    const v = compareValueOf(f, t)
    if (v) { out[f] = v; shown.push(f); used.push(h.id) }
  }
  if (used.length) void Promise.resolve(supabase.rpc('bl_layout_hint_used', { p_ids: used })).catch(() => undefined)
  return { values: out, scanned: scanned && COMPARE_FIELDS.some((f) => !out[f]), layoutKey: key, shown }
}

export async function readCompare(file: DocFile, opts?: { hints?: boolean }): Promise<{ values: CompareValues; scanned: boolean; layoutKey?: string | null; shown?: CompareField[] }> {
  const empty = Object.fromEntries(COMPARE_FIELDS.map((f) => [f, ''])) as CompareValues
  const isPdf = (file.content_type ?? '').includes('pdf') || /\.pdf$/i.test(file.file_name)
  const url = await signedUrl(file.storage_path)
  if (!isPdf || !url) return { values: empty, scanned: true }
  const buf = await (await fetch(url, { signal: AbortSignal.timeout(60_000) })).arrayBuffer()
  const src: BlSource = { buf, isPdf: true, type: file.content_type || 'application/pdf' }
  const lines = await pdfLines(buf)
  const text = lines.map((l) => l.text)
  if (text.join('').replace(/\s/g, '').length < 40) return opts?.hints ? withHints(file, src, empty, true, null) : { values: empty, scanned: true }
  const { read } = parseBl(lines)
  const all = text.join(' ')
  const cons = [...new Set((all.match(/\b[A-Z]{4}\d{7}\b/g) ?? []))]
  const vol = all.match(/(\d+(?:[.,]\d+)?)\s*(CBM|M3|CUBIC)/i)
  const terms = all.match(/\b(FREIGHT\s+)?(PREPAID|COLLECT)\b/i)
  const values: CompareValues = {
      Shipper: read.shipper ?? '', Consignee: read.consignee ?? '', Notify: read.notify_party ?? '',
      'Marks and numbers': after(text, /MARKS\s*(AND|&)\s*NUMBERS?/i, 2),
      'Commodity description': after(text, /(DESCRIPTION OF (GOODS|PACKAGES)|COMMODITY)/i, 3),
      'Container nos': cons.join(', '), 'Package counts': read.packages ?? '', Weight: read.gross_weight_kg ?? '',
      Volume: vol ? `${vol[1]} CBM` : '', 'Freight terms': terms ? terms[2].toUpperCase() : '',
  }
  if (opts?.hints) return withHints(file, src, values, false, read._layout_key ?? null)
  return { scanned: false, values }
}

/**
 * 19 Dec (Ameya): keeps the place a person showed for a compare field on an SI or HBL draft (SQL 2043), so every later SI or HBL draft
 * printed the same way is read there first. Nothing else is saved: the check reads the file again with the place.
 */
export async function teachCompare(args: { file: DocFile; field: CompareField; page: number; box: Box; text: string; src: BlSource; ffId: string; layoutKey?: string | null }): Promise<{ error?: string; msg?: string }> {
  const { file, field, page, box, text, src, ffId } = args
  let key = args.layoutKey ?? ''; let name = ''
  try { const lk = await layoutOf(src); key = key || lk.key; name = lk.name } catch { /* no key */ }
  if (!key) return { error: 'The printed heading of this file could not be read, so the place cannot be kept for next time.' }
  const { error } = await supabase.rpc('bl_layout_hint_save', { p_slot: file.slot, p_layout_key: key, p_layout_name: name, p_field: cmpHintField(field), p_page: page, p_box: box, p_sample: text.slice(0, 600), p_ff: ffId, p_check: null })
  if (error) return { error: /Unknown BL/.test(error.message) ? 'The place could not be kept: the database change for this (SQL 2043) is not in yet.' : `The place could not be kept: ${error.message}` }
  return { msg: `Saved. The ${field.toLowerCase()} is read from the place you showed, on this file and every one printed the same way.` }
}
