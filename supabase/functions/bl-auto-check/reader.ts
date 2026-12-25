// 19 Dec (Ameya: run the RKS BL checker "automatically every 20 seconds"): the server's half of the BL reader. The app reads a PDF's own
// text with pdf.js (src/lib/blReader.ts pdfLines); this does the same on the server, through any pdf.js document (unpdf in the edge
// function, pdfjs in tests), and hands the lines to the same pure reader (_shared/bl/blParse.ts). OCR (scans, photos, our details printed as
// a picture) needs a browser, so a file that needs it is left for the app to read when the booking is opened.
import { linesFromItems, type Line, type TextItem } from '../_shared/bl/blParse.ts'
import type { Box } from '../_shared/bl/blTeach.ts'

type Annot = { fieldValue?: unknown; contentsObj?: { str?: string }; rect?: number[] }
export interface PdfPage {
  getTextContent: () => Promise<{ items: unknown[] }>
  getAnnotations?: () => Promise<Annot[]>
  getViewport: (o: { scale: number }) => { width: number; height: number; convertToViewportPoint?: (x: number, y: number) => number[] }
}
export interface PdfDoc { numPages: number; getPage: (n: number) => Promise<PdfPage> }

/** Text of the first 8 pages, as lines, with the text typed into form fields and comment boxes (as the app's pdfLines). */
export async function pdfLines(doc: PdfDoc): Promise<Line[]> {
  const out: Line[] = []
  for (let p = 1; p <= Math.min(doc.numPages, 8); p++) {
    const page = await doc.getPage(p)
    const items = [...((await page.getTextContent()).items as TextItem[])]
    try {
      for (const a of (await page.getAnnotations?.()) ?? []) {
        const v = typeof a.fieldValue === 'string' ? a.fieldValue : a.contentsObj?.str
        if (!v || !v.trim() || !a.rect || a.rect.length < 4) continue
        v.split(/\r?\n/).forEach((t, i) => { if (t.trim()) items.push({ str: t.trim(), transform: [1, 0, 0, 1, a.rect![0] + 2, a.rect![3] - 9 - i * 9], width: t.length * 4.5 }) })
      }
    } catch { /* no annotations */ }
    out.push(...linesFromItems(items, p))
  }
  return out
}

/** True when the PDF has (almost) no text of its own: a scan, to be read by OCR in a browser. */
export const isScan = (lines: Line[]) => lines.map((l) => l.text).join('').replace(/\s/g, '').length < 40

/** The PDF's own text inside a box a person showed on an earlier BL of the same layout (as the app's textInBox). */
export async function textInBox(doc: PdfDoc, page: number, box: Box): Promise<string> {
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
