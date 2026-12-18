import { supabase } from './supabaseClient'
import { signedUrl, type DocFile } from './ffDocs'
import type { FfShipment } from './types'
import { RKS_DETAILS, fixOcrOwn } from './blOwnDetails'
import { linesFromItems, parseBl, type BlField, type BlRead, type Line, type TextItem } from './blParse'

export type { BlField, BlRead } from './blParse'

type Annot = { fieldValue?: unknown; contentsObj?: { str?: string }; rect?: number[]; subtype?: string }
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: unknown[] }>; getAnnotations?: () => Promise<Annot[]>; getViewport: (o: { scale: number }) => { width: number; height: number }; render: (o: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number }; canvas?: HTMLCanvasElement }) => { promise: Promise<void> } }> }
async function openPdf(data: ArrayBuffer): Promise<PdfDoc> {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  // 18 Dec: pdf.js takes over (detaches) the buffer it is given, so it always gets its own copy; a scan read twice
  // (text first, then OCR) used to fail with "Cannot perform Construct on a detached ArrayBuffer"
  return (await pdfjs.getDocument({ data: data.slice(0) }).promise) as unknown as PdfDoc
}

/**
 * A scanned PDF's pages as pictures for OCR, first 3 pages (or `max`). 18 Dec (Siddharth: "please refine the ocr model"): drawn about
 * 3,000 px wide (small print such as a GST number stays readable) with a white margin all round, because OCR drops letters that touch
 * the picture's edge (the GNW scan on RKSF2627000001 lost "T" of TRADE, "G" of GST, "N" of NOTIFY).
 */
async function pdfPages(data: ArrayBuffer, max = 3): Promise<HTMLCanvasElement[]> {
  const doc = await openPdf(data)
  const out: HTMLCanvasElement[] = []
  for (let p = 1; p <= Math.min(doc.numPages, max); p++) {
    const page = await doc.getPage(p)
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(5, 3000 / Math.max(1, base.width)) })
    const pad = Math.round(viewport.width * 0.04)
    const sheet = document.createElement('canvas')
    sheet.width = Math.round(viewport.width); sheet.height = Math.round(viewport.height)
    const sctx = sheet.getContext('2d')
    if (!sctx) continue
    sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, sheet.width, sheet.height)
    await page.render({ canvasContext: sctx, viewport, canvas: sheet }).promise
    const canvas = document.createElement('canvas')
    canvas.width = sheet.width + 2 * pad; canvas.height = sheet.height + 2 * pad
    const ctx = canvas.getContext('2d')
    if (!ctx) continue
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(sheet, pad, pad)
    out.push(canvas)
  }
  return out
}

/**
 * OCR of pictures (scanned pages or photos) into the same lines the PDF reader makes: every word gets an x and y on a page about
 * 595 units wide (an A4 PDF's width), y counted from the bottom as in a PDF. Lines a few units apart are taken as one row.
 */
export async function ocrLines(images: (HTMLCanvasElement | Blob)[], onProgress?: (m: string) => void, psm?: string): Promise<Line[]> {
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('eng')
  const out: Line[] = []
  try {
    // psm '11' (sparse text) finds small print scattered in boxes that the page layout reading skips
    await worker.setParameters({ preserve_interword_spaces: '1', ...(psm ? { tessedit_pageseg_mode: psm as never } : {}) })
    for (const [i, img] of images.entries()) {
      onProgress?.(`Reading page ${i + 1} of ${images.length} with OCR…`)
      const { data } = await worker.recognize(img, {}, { blocks: true })
      const width = img instanceof HTMLCanvasElement ? img.width : Math.max(1, ...((data.blocks ?? []).map((b) => b.bbox.x1)))
      const height = img instanceof HTMLCanvasElement ? img.height : Math.max(1, ...((data.blocks ?? []).map((b) => b.bbox.y1)))
      const k = 595 / width
      const items: TextItem[] = []
      for (const b of data.blocks ?? []) for (const para of b.paragraphs) for (const line of para.lines) {
        // all words of one OCR line share the line's middle, so a line never splits into two rows
        const y = (height - (line.bbox.y0 + line.bbox.y1) / 2) * k
        for (const w of line.words) {
          if (!w.text.trim() || w.confidence < 20) continue
          items.push({ str: w.text, transform: [1, 0, 0, 1, w.bbox.x0 * k, y], width: (w.bbox.x1 - w.bbox.x0) * k })
        }
      }
      out.push(...linesFromItems(items, i + 1, 4))
    }
  } finally { await worker.terminate() }
  return out
}

/**
 * 7 Dec (Phases 36/37), RKS: read an uploaded HBL/MBL and have the server compare it with the booking (save_bl_check, migration 0236).
 *
 * Final decisions (15 Dec): the reader handles digital PDFs (their own text, with pdf.js), scanned PDFs (each page drawn with pdf.js and
 * read with Tesseract OCR) and photos (Tesseract), all in the staff member's own browser, free. OCR words are placed on the page the same
 * way pdf.js text is, so the same label reading works on both. The check is saved with method 'text' or 'ocr'. The BL check card then
 * compares the read live with the booking, the other BL and the Admin's rules (blCompare.ts).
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

/**
 * Text of the first pages of a PDF, as lines. 18 Dec: also the text typed into form fields and comment boxes on the page
 * (some lines fill the consignee's GST/PAN into a form field, which is not part of the page text), and up to 8 pages.
 */
export async function pdfLines(data: ArrayBuffer): Promise<Line[]> {
  const doc = await openPdf(data)
  const out: Line[] = []
  for (let p = 1; p <= Math.min(doc.numPages, 8); p++) {
    const page = await doc.getPage(p)
    const items = [...((await page.getTextContent()).items as TextItem[])]
    try {
      for (const a of (await page.getAnnotations?.()) ?? []) {
        const v = typeof a.fieldValue === 'string' ? a.fieldValue : a.contentsObj?.str
        if (!v || !v.trim() || !a.rect || a.rect.length < 4) continue
        // a multi-line field: one item per line, from the top of the field down
        v.split(/\r?\n/).forEach((t, i) => { if (t.trim()) items.push({ str: t.trim(), transform: [1, 0, 0, 1, a.rect![0] + 2, a.rect![3] - 9 - i * 9], width: t.length * 4.5 }) })
      }
    } catch { /* no annotations */ }
    out.push(...linesFromItems(items, p))
  }
  return out
}

/** Downloads a stored HBL/MBL, reads it (text, else OCR), and saves the check. Returns the check, or an error message. */
export async function runBlCheck(file: DocFile, shipment: Pick<FfShipment, 'lineName' | 'carrierName' | 'hblNo' | 'mblNo'> & { bookingType?: FfShipment['bookingType'] }, onProgress?: (m: string) => void, opts?: { quiet?: boolean }): Promise<{ check?: BlCheck; error?: string; scanned?: boolean; read?: BlRead }> {
  const url = await signedUrl(file.storage_path)
  if (!url) return { error: 'Could not open the BL file.' }
  const lineKey = (shipment.lineName || shipment.carrierName || '').trim().toUpperCase()
  let read: BlRead = { containers: [] }
  let used: Partial<Record<BlField, string>> = {}
  const isPdf = (file.content_type ?? '').includes('pdf') || /\.pdf$/i.test(file.file_name)
  const isImage = (file.content_type ?? '').startsWith('image/') || /\.(jpe?g|png)$/i.test(file.file_name)
  let lines: Line[] = []
  let method: 'text' | 'ocr' = 'text'
  let buf: ArrayBuffer | null = null
  try {
    buf = await (await fetch(url)).arrayBuffer()
    if (isPdf) {
      lines = await pdfLines(buf)
      // a scan has (almost) no text layer: draw the pages and read them with OCR
      if (lines.map((l) => l.text).join('').replace(/\s/g, '').length < 40) { method = 'ocr'; lines = await ocrLines(await pdfPages(buf, 4), onProgress) }
    } else if (isImage) { method = 'ocr'; lines = await ocrLines([new Blob([buf], { type: file.content_type || 'image/jpeg' })], onProgress) }
    else return { error: 'Only a PDF, JPG or PNG BL can be read.' }
  } catch (e) {
    return { error: `Could not read this file${e instanceof Error && e.message ? ` (${e.message})` : ''}.` }
  }
  if (method === 'ocr') lines = lines.map((l) => ({ ...l, text: fixOcrOwn(l.text), cells: l.cells.map((c) => ({ ...c, text: fixOcrOwn(c.text) })) }))
  if (lines.map((l) => l.text).join('').replace(/\s/g, '').length < 40) read._scanned = true
  else {
    let extra: Partial<Record<BlField, string[]>> = {}
    if (lineKey) {
      const { data } = await supabase.from('bl_profiles').select('labels').eq('line_key', lineKey).maybeSingle()
      extra = ((data as { labels?: Partial<Record<BlField, string[]>> } | null)?.labels) ?? {}
    }
    ;({ read, used } = parseBl(lines, extra, { blNo: file.slot === 'HBL' ? shipment.hblNo : shipment.mblNo }))
    // 18 Dec (Siddharth: "im sure the pan and gst is there"): on an import, our details (name, GST, PAN) are not all in the PDF's text
    // (a stamp, a pasted picture or a drawn box). Read pages 1 and 2 as pictures too and keep the lines that carry our details, so the
    // check finds them anywhere on the BL.
    const t = (read._text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const ours = t.includes(RKS_DETAILS.nameKey) && t.includes(RKS_DETAILS.gst) && t.includes(RKS_DETAILS.pan)
    if (isPdf && buf && !ours && shipment.bookingType !== 'Export') {
      try {
        // every page (up to 6), read twice: page layout, then sparse text for small print in boxes
        const pics = await pdfPages(buf, 6)
        const ourLine = (x: string) => {
          const k = x.toUpperCase().replace(/[^A-Z0-9]/g, '')
          return k.includes(RKS_DETAILS.gst) || k.includes(RKS_DETAILS.pan) || k.includes(RKS_DETAILS.nameKey) || k.includes('CRESCENTBUS') || k.includes('KHERANI') || k.includes(RKS_DETAILS.mobile) || x.toLowerCase().includes(RKS_DETAILS.mail)
        }
        const keep: string[] = []
        for (const psm of [undefined, '11']) {
          const seen = await ocrLines(pics, onProgress, psm)
          keep.push(...seen.map((l) => fixOcrOwn(l.text)).filter(ourLine))
          const k = keep.join(' ').toUpperCase().replace(/[^A-Z0-9]/g, '')
          if (k.includes(RKS_DETAILS.gst) && k.includes(RKS_DETAILS.pan)) break
        }
        if (keep.length) read._text = `${read._text ?? ''}\n${keep.join('\n')}`.slice(0, 48000)
      } catch { /* keep the text read */ }
    }
  }
  read._method = method

  // quiet (Check and sync all, SQL 1370): the same check, without the mail and bell to Admin and Documentation
  const { data, error } = await supabase.rpc(opts?.quiet ? 'save_bl_check_quiet' : 'save_bl_check', { p_file: file.id, p_read: read, p_method: method })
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
  return { check: (row as BlCheck | null) ?? undefined, scanned: read._scanned, read }
}

export async function listBlChecks(shipmentDbId: string): Promise<BlCheck[]> {
  const { data } = await supabase.from('bl_checks').select('*').eq('ff_shipment_id', shipmentDbId).order('created_at', { ascending: false }).limit(20)
  return (data as BlCheck[]) ?? []
}

export async function confirmBlCheck(id: string, note: string): Promise<string | null> {
  const { error } = await supabase.rpc('confirm_bl_check', { p_id: id, p_note: note })
  return error?.message ?? null
}
