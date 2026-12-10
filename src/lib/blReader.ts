import { supabase } from './supabaseClient'
import { signedUrl, type DocFile } from './ffDocs'
import type { FfShipment } from './types'
import { linesFromItems, parseBl, type BlField, type BlRead, type Line, type TextItem } from './blParse'

export type { BlField, BlRead } from './blParse'

/**
 * 7 Dec (Phases 36/37), RKS: read an uploaded HBL/MBL and have the server compare it with the booking (save_bl_check, migration 0236).
 *
 * Reading today = the text layer of a DIGITAL PDF, in the browser, with pdf.js (free, loaded only when a BL is checked). No paid
 * OCR or AI. A scanned PDF or a photo has no text layer: the check is still saved (every field "unreadable", so a person checks it by
 * hand), and the result says "needs OCR". Hook for later: an OCR/AI reader only has to produce the same BlRead and call save with
 * method 'ocr' or 'ai'.
 *
 * Fields are found by their printed label ("Port of Loading", "For delivery please apply to", …). Labels that worked before for the
 * same shipping line (bl_profiles) are tried first, and each label that led to a matching value is recorded again (record_bl_label),
 * so reading improves per line.
 */
export interface BlResult { field: string; label: string; bl: string | number | null; booking: string | number | null; status: 'match' | 'differs' | 'unreadable' | 'not on booking'; detail?: string }
export interface BlCheck {
  id: string; ff_shipment_id: string; doc_file_id: string | null; slot: 'HBL' | 'MBL'; method: string; read: BlRead
  results: BlResult[]; mismatches: number; unreadable: number; delivery_agent_ok: boolean | null; status: 'ok' | 'mismatch' | 'unreadable'
  confirmed_at: string | null; confirmed_by: string | null; confirm_note: string | null; created_by_name: string | null; created_at: string
}

/** Text of the first pages of a PDF, as lines. */
export async function pdfLines(data: ArrayBuffer): Promise<Line[]> {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const doc = await pdfjs.getDocument({ data }).promise
  const out: Line[] = []
  for (let p = 1; p <= Math.min(doc.numPages, 4); p++) out.push(...linesFromItems((await (await doc.getPage(p)).getTextContent()).items as TextItem[], p))
  return out
}

/** Downloads a stored HBL/MBL, reads it, and saves the server's comparison. Returns the check, or an error message. */
export async function runBlCheck(file: DocFile, shipment: FfShipment): Promise<{ check?: BlCheck; error?: string; scanned?: boolean }> {
  const url = await signedUrl(file.storage_path)
  if (!url) return { error: 'Could not open the BL file.' }
  const lineKey = (shipment.lineName || shipment.carrierName || '').trim().toUpperCase()
  let read: BlRead = { containers: [] }
  let used: Partial<Record<BlField, string>> = {}
  const isPdf = (file.content_type ?? '').includes('pdf') || /\.pdf$/i.test(file.file_name)
  if (isPdf) {
    try {
      const buf = await (await fetch(url)).arrayBuffer()
      const lines = await pdfLines(buf)
      if (lines.map((l) => l.text).join('').replace(/\s/g, '').length < 40) read._scanned = true
      else {
        let extra: Partial<Record<BlField, string[]>> = {}
        if (lineKey) {
          const { data } = await supabase.from('bl_profiles').select('labels').eq('line_key', lineKey).maybeSingle()
          extra = ((data as { labels?: Partial<Record<BlField, string[]>> } | null)?.labels) ?? {}
        }
        ;({ read, used } = parseBl(lines, extra, { blNo: file.slot === 'HBL' ? shipment.hblNo : shipment.mblNo }))
      }
    } catch {
      return { error: 'Could not read this PDF.' }
    }
  } else read._scanned = true   // a photo or Office file: no text layer to read (OCR hook)

  const { data, error } = await supabase.rpc('save_bl_check', { p_file: file.id, p_read: read, p_method: 'text' })
  if (error) return { error: error.message }
  const res = data as { id: string; results: BlResult[] }
  // learn per line: the labels that led to a matching value
  if (lineKey) {
    for (const r of res.results ?? []) {
      const f = (r.field === 'gross_weight' ? 'gross_weight_kg' : r.field) as BlField
      if (r.status === 'match' && used[f]) void Promise.resolve(supabase.rpc('record_bl_label', { p_line: lineKey, p_field: f, p_label: used[f] })).catch(() => undefined)
    }
  }
  const { data: row } = await supabase.from('bl_checks').select('*').eq('id', res.id).maybeSingle()
  return { check: (row as BlCheck | null) ?? undefined, scanned: read._scanned }
}

export async function listBlChecks(shipmentDbId: string): Promise<BlCheck[]> {
  const { data } = await supabase.from('bl_checks').select('*').eq('ff_shipment_id', shipmentDbId).order('created_at', { ascending: false }).limit(20)
  return (data as BlCheck[]) ?? []
}

export async function confirmBlCheck(id: string, note: string): Promise<string | null> {
  const { error } = await supabase.rpc('confirm_bl_check', { p_id: id, p_note: note })
  return error?.message ?? null
}
