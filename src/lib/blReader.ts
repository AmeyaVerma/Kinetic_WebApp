import { supabase } from './supabaseClient'
import { signedUrl, type DocFile } from './ffDocs'
import type { FfShipment } from './types'
import { fixOcrOwn } from './blOwnDetails'
import { ownBlDetails } from './blOwn'
import { linesFromItems, parseBl, layoutKeyOf, type BlField, type BlRead, type Line, type TextItem } from './blParse'
import { applyShown, sameLayout, type Box, type LayoutHint, type TeachField } from './blTeach'

export type { BlField, BlRead } from './blParse'

/** A line read by OCR, with the open company's own GST and PAN put right. */
const ownFix = (line: string): string => { const own = ownBlDetails(); return own ? fixOcrOwn(line, own) : line }

type Annot = { fieldValue?: unknown; contentsObj?: { str?: string }; rect?: number[]; subtype?: string }
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: unknown[] }>; getAnnotations?: () => Promise<Annot[]>; getViewport: (o: { scale: number }) => { width: number; height: number; convertToViewportPoint?: (x: number, y: number) => number[] }; render: (o: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number }; canvas?: HTMLCanvasElement }) => { promise: Promise<void> } }> }
async function openPdf(data: ArrayBuffer): Promise<PdfDoc> {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  // 18 Dec: pdf.js takes over (detaches) the buffer it is given, so it always gets its own copy; a scan read twice
  // (text first, then OCR) used to fail with "Cannot perform Construct on a detached ArrayBuffer"
  return (await pdfjs.getDocument({ data: data.slice(0), isEvalSupported: false }).promise) as unknown as PdfDoc
}

/**
 * A scanned PDF's pages as pictures for OCR, first 3 pages (or `max`). 18 Dec (Siddharth: "please refine the ocr model"): drawn about
 * 3,000 px wide (small print such as a GST number stays readable) with a white margin all round, because OCR drops letters that touch
 * the picture's edge (the GNW scan on RKSF2627000001 lost "T" of TRADE, "G" of GST, "N" of NOTIFY).
 */
export async function pdfPages(data: ArrayBuffer, max = 3): Promise<HTMLCanvasElement[]> {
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

/** Every word of a PDF with its place, for papers that are one long table (a customer's ledger, kr/110). Empty for a scan. */
export interface PdfWord { page: number; y: number; x: number; end: number; s: string }
export async function pdfWords(data: ArrayBuffer, maxPages = 60): Promise<PdfWord[]> {
  const doc = await openPdf(data), out: PdfWord[] = []
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    for (const i of (await (await doc.getPage(p)).getTextContent()).items as TextItem[]) if (i.str?.trim() && i.transform) out.push({ page: p, y: i.transform[5], x: i.transform[4], end: i.transform[4] + (i.width ?? 0), s: i.str.trim() })
  }
  return out
}

/** Downloads a stored HBL/MBL, reads it (text, else OCR), and saves the check. Returns the check, or an error message. */
type ShipFacts = Pick<FfShipment, 'lineName' | 'carrierName' | 'hblNo' | 'mblNo'> & { bookingType?: FfShipment['bookingType'] }
export async function runBlCheck(file: DocFile, shipment: ShipFacts, onProgress?: (m: string) => void, opts?: { quiet?: boolean; keep?: { field: string; text: string }[] }): Promise<{ check?: BlCheck; error?: string; scanned?: boolean; read?: BlRead }> {
  const got = await readBlFile(file, shipment, onProgress)
  if ('error' in got) return { error: got.error }
  const { used, method, lineKey } = got
  let read = got.read
  // 19 Dec: values a person showed by hand on this very file (and corrected) stay when it is read again
  if (opts?.keep?.length && (file.slot === 'HBL' || file.slot === 'MBL')) for (const k of opts.keep) read = applyShown(read, file.slot, k.field as TeachField, k.text)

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

/**
 * 19 Dec: reads an uploaded HBL, MBL or SI (text, else OCR) without saving anything. runBlCheck saves the HBL/MBL read; an SI read is used
 * only to check the HBL against it (blAuto.ts) when the booking has an SI and no MBL.
 */
export async function readBlFile(file: Pick<DocFile, 'slot' | 'storage_path' | 'file_name' | 'content_type'>, shipment: ShipFacts, onProgress?: (m: string) => void, link?: string /* the file is not in the freight files (NVOCC, SQL 3678) */): Promise<{ read: BlRead; used: Partial<Record<BlField, string>>; method: 'text' | 'ocr'; lineKey: string } | { error: string }> {
  const url = link ?? await signedUrl(file.storage_path)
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
    buf = await (await fetch(url, { signal: AbortSignal.timeout(60_000) })).arrayBuffer()
    if (isPdf) {
      lines = await pdfLines(buf)
      // a scan has (almost) no text layer: draw the pages and read them with OCR
      if (lines.map((l) => l.text).join('').replace(/\s/g, '').length < 40) { method = 'ocr'; lines = await ocrLines(await pdfPages(buf, 4), onProgress) }
    } else if (isImage) { method = 'ocr'; lines = await ocrLines([new Blob([buf], { type: file.content_type || 'image/jpeg' })], onProgress) }
    else return { error: 'Only a PDF, JPG or PNG BL can be read.' }
  } catch (e) {
    return { error: `Could not read this file${e instanceof Error && e.message ? ` (${e.message})` : ''}.` }
  }
  if (method === 'ocr') lines = lines.map((l) => ({ ...l, text: ownFix(l.text), cells: l.cells.map((c) => ({ ...c, text: ownFix(c.text) })) }))
  if (lines.map((l) => l.text).join('').replace(/\s/g, '').length < 40) read._scanned = true
  else {
    let extra: Partial<Record<BlField, string[]>> = {}
    if (lineKey) {
      const { data } = await supabase.from('bl_profiles').select('labels').eq('line_key', lineKey).maybeSingle()
      extra = ((data as { labels?: Partial<Record<BlField, string[]>> } | null)?.labels) ?? {}
    }
    ;({ read, used } = parseBl(lines, extra, { blNo: file.slot === 'HBL' ? shipment.hblNo : file.slot === 'MBL' ? shipment.mblNo : null }))
    // 18 Dec (Siddharth: "im sure the pan and gst is there"): on an import, our details (name, GST, PAN) are not all in the PDF's text
    // (a stamp, a pasted picture or a drawn box). Read pages 1 and 2 as pictures too and keep the lines that carry our details, so the
    // check finds them anywhere on the BL.
    const t = (read._text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
    const own = ownBlDetails(), ours = !own || t.includes(own.nameKey) && t.includes(own.gst) && t.includes(own.pan)
    if (isPdf && buf && !ours && shipment.bookingType !== 'Export') {
      try {
        // every page (up to 6), read twice: page layout, then sparse text for small print in boxes
        const pics = await pdfPages(buf, 6)
        const ourLine = (x: string) => {
          const k = x.toUpperCase().replace(/[^A-Z0-9]/g, '')
          return k.includes(own.gst) || k.includes(own.pan) || k.includes(own.nameKey) || own.address.some((a) => a.keys.some((v) => v.length > 6 && k.includes(v))) || !!own.mobile && k.includes(own.mobile) || !!own.mail && x.toLowerCase().includes(own.mail)
        }
        const keep: string[] = []
        for (const psm of [undefined, '11']) {
          const seen = await ocrLines(pics, onProgress, psm)
          keep.push(...seen.map((l) => ownFix(l.text)).filter(ourLine))
          const k = keep.join(' ').toUpperCase().replace(/[^A-Z0-9]/g, '')
          if (k.includes(own.gst) && k.includes(own.pan)) break
        }
        if (keep.length) read._text = `${read._text ?? ''}\n${keep.join('\n')}`.slice(0, 48000)
      } catch { /* keep the text read */ }
    }
  }
  // 19 Dec: places a person showed on an earlier BL of the same layout are read first (bl_layout_hints, SQL 1498)
  if (!read._scanned && buf && (file.slot === 'HBL' || file.slot === 'MBL')) {
    try { read = await applyLayoutHints(read, file.slot as 'HBL' | 'MBL', { buf, isPdf, type: file.content_type ?? '' }, onProgress) } catch { /* keep the read */ }
  }
  read._method = method
  return { read, used, method, lineKey }
}

export async function listBlChecks(shipmentDbId: string): Promise<BlCheck[]> {
  const { data } = await supabase.from('bl_checks').select('*').eq('ff_shipment_id', shipmentDbId).order('created_at', { ascending: false }).limit(20)
  return (data as BlCheck[]) ?? []
}

export async function confirmBlCheck(id: string, note: string): Promise<string | null> {
  const { error } = await supabase.rpc('confirm_bl_check', { p_id: id, p_note: note })
  return error?.message ?? null
}

/** 19 Dec: an HBL or MBL file in the browser, to draw its pages and read a box on them. */
export interface BlSource { buf: ArrayBuffer; isPdf: boolean; type: string }
export async function loadBlSource(file: DocFile): Promise<BlSource | null> {
  const url = await signedUrl(file.storage_path)
  if (!url) return null
  const buf = await (await fetch(url, { signal: AbortSignal.timeout(60_000) })).arrayBuffer()
  return { buf, isPdf: (file.content_type ?? '').includes('pdf') || /\.pdf$/i.test(file.file_name), type: file.content_type || (/\.png$/i.test(file.file_name) ? 'image/png' : 'image/jpeg') }
}

async function imageCanvas(src: BlSource): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(new Blob([src.buf], { type: src.type }))
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height
  c.getContext('2d')?.drawImage(bmp, 0, 0)
  return c
}

/** One page as a picture about `width` px wide (a photo is one page). */
export async function pageCanvas(src: BlSource, page: number, width: number): Promise<{ canvas: HTMLCanvasElement; pages: number; /** the page's own width, in the units its text is placed in */ wide: number }> {
  if (!src.isPdf) {
    const img = await imageCanvas(src)
    const k = width / img.width
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
    const ctx = c.getContext('2d'); if (ctx) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height) }
    return { canvas: c, pages: 1, wide: 595 }
  }
  const doc = await openPdf(src.buf)
  const p = await doc.getPage(Math.min(Math.max(1, page), doc.numPages))
  const base = p.getViewport({ scale: 1 })
  const viewport = p.getViewport({ scale: Math.min(6, width / Math.max(1, base.width)) })
  const c = document.createElement('canvas'); c.width = Math.round(viewport.width); c.height = Math.round(viewport.height)
  const ctx = c.getContext('2d')
  if (ctx) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); await p.render({ canvasContext: ctx, viewport, canvas: c }).promise }
  return { canvas: c, pages: doc.numPages, wide: base.width }
}

/** The PDF's own text inside a box on a page, as printed lines. */
async function textInBox(src: BlSource, page: number, box: Box): Promise<string> {
  if (!src.isPdf) return ''
  const doc = await openPdf(src.buf)
  if (page > doc.numPages) return ''
  const p = await doc.getPage(page)
  const vp = p.getViewport({ scale: 1 })
  const items = (await p.getTextContent()).items as TextItem[]
  const inside = items.filter((it) => {
    if (!it.str?.trim() || !it.transform) return false
    const [x, y] = vp.convertToViewportPoint ? vp.convertToViewportPoint(it.transform[4], it.transform[5]) : [it.transform[4], vp.height - it.transform[5]]
    const h = Math.abs(it.transform[3]) || 8
    const cx = (x + (it.width ?? 0) / 2) / vp.width; const cy = (y - h / 2) / vp.height
    return cx >= box.x0 && cx <= box.x1 && cy >= box.y0 && cy <= box.y1
  })
  return linesFromItems(inside, page).map((l) => l.text).join('\n').trim()
}

/** OCR of a box on a page, drawn large with a white margin. */
async function ocrBox(src: BlSource, page: number, box: Box, onProgress?: (m: string) => void): Promise<string> {
  const { canvas } = await pageCanvas(src, page, 3000)
  const m = 0.006
  const x = Math.max(0, (box.x0 - m) * canvas.width); const y = Math.max(0, (box.y0 - m) * canvas.height)
  const w = Math.min(canvas.width - x, (box.x1 - box.x0 + 2 * m) * canvas.width); const h = Math.min(canvas.height - y, (box.y1 - box.y0 + 2 * m) * canvas.height)
  if (w < 4 || h < 4) return ''
  const pad = 40
  const c = document.createElement('canvas'); c.width = Math.round(w + 2 * pad); c.height = Math.round(h + 2 * pad)
  const ctx = c.getContext('2d'); if (!ctx) return ''
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(canvas, x, y, w, h, pad, pad, w, h)
  const lines = await ocrLines([c], onProgress, '6')
  return lines.map((l) => ownFix(l.text)).join('\n').trim()
}

/** What is printed inside a box: the PDF's own text, else OCR of that part of the page. */
export async function readBox(src: BlSource, page: number, box: Box, onProgress?: (m: string) => void): Promise<string> {
  const t = await textInBox(src, page, box)
  if (t.replace(/\s/g, '').length >= 3) return t
  return ocrBox(src, page, box, onProgress)
}

/** The BL's layout key from its first page (for a read made before the reader kept it). */
export async function layoutOf(src: BlSource, onProgress?: (m: string) => void): Promise<{ key: string; name: string }> {
  let lines: Line[] = src.isPdf ? await pdfLines(src.buf) : []
  if (lines.map((l) => l.text).join('').replace(/\s/g, '').length < 40) {
    const { canvas } = await pageCanvas(src, 1, 2000)
    lines = await ocrLines([canvas], onProgress)
  }
  return layoutKeyOf(lines)
}

export async function loadLayoutHints(slot: string): Promise<LayoutHint[]> {
  const { data } = await supabase.from('bl_layout_hints').select('id, slot, layout_key, layout_name, field, page, x0, y0, x1, y1, sample, created_at').eq('slot', slot)
  return ((data as LayoutHint[] | null) ?? []).map((h) => ({ ...h, x0: Number(h.x0), y0: Number(h.y0), x1: Number(h.x1), y1: Number(h.y1) }))
}

/** Reads every place a person showed on an earlier BL of this layout and puts what is printed there into the read. */
export async function applyLayoutHints(read: BlRead, slot: 'HBL' | 'MBL', src: BlSource, onProgress?: (m: string) => void): Promise<BlRead> {
  if (!read._layout_key) return read
  const hints = (await loadLayoutHints(slot)).filter((h) => sameLayout(h.layout_key, read._layout_key!))
  if (!hints.length) return read
  const used: string[] = []
  let out: BlRead = { ...read, _hints_seen: hints.map((h) => h.id) }
  for (const h of hints) {
    onProgress?.(`Reading the place shown for the ${h.field.replace(/_/g, ' ')}…`)
    const t = await readBox(src, h.page, h)
    if (t.replace(/\s/g, '').length < 2) continue
    out = applyShown(out, slot, h.field as TeachField, t)
    out._taught = out._taught?.map((x) => (x.field === h.field ? { ...x, hint: h.id } : x))
    used.push(h.id)
  }
  if (used.length) void Promise.resolve(supabase.rpc('bl_layout_hint_used', { p_ids: used })).catch(() => undefined)
  return out
}

/** 19 Dec: saves what a person showed: the read with that value (a new check) and the place, for every later BL of the same layout. */
export async function teachBl(args: { file: DocFile; check: BlCheck; slot: 'HBL' | 'MBL'; field: TeachField; page: number; box: Box; text: string; src: BlSource; ffId: string }): Promise<{ check?: BlCheck; error?: string }> {
  const { file, check, slot, field, page, box, text, src, ffId } = args
  let key = check.read._layout_key ?? ''; let name = check.read._layout_name ?? ''
  if (!key) { try { const lk = await layoutOf(src); key = lk.key; name = lk.name } catch { /* no key */ } }
  const read = applyShown({ ...check.read, _layout_key: key || check.read._layout_key, _layout_name: name || check.read._layout_name }, slot, field, text)
  const method = check.method === 'ocr' || check.read._method === 'ocr' ? 'ocr' : 'text'
  const { data, error } = await supabase.rpc('save_bl_check_quiet', { p_file: file.id, p_read: read, p_method: method })
  if (error) return { error: error.message }
  if (key) {
    const { error: he } = await supabase.rpc('bl_layout_hint_save', { p_slot: slot, p_layout_key: key, p_layout_name: name, p_field: field, p_page: page, p_box: box, p_sample: text.slice(0, 600), p_ff: ffId, p_check: (data as { id: string }).id })
    if (he) return { error: `Saved for this booking, but the place was not kept for next time: ${he.message}` }
  }
  const { data: row } = await supabase.from('bl_checks').select('*').eq('id', (data as { id: string }).id).maybeSingle()
  return { check: (row as BlCheck | null) ?? undefined }
}
