import type { Line } from './blParse'
import type { SiRead } from './siRead'

/**
 * A customer's SI as a file: PDF, photo or scan, Word or Excel. What it is is told from its first bytes, never from its name. Word and Excel are opened here in the browser and shown as
 * plain text and tables, so nothing in them can run and no file goes to an outside service.
 */
export type SiKind = 'pdf' | 'image' | 'word' | 'excel'
export type SiBlock = { t: 'p'; text: string } | { t: 'table'; name?: string; rows: string[][] }
export const SI_ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx'
const MIME: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
/** A small zip can hold a huge file: more than this unpacked is not opened. */
const MAX_UNPACKED = 80 * 1024 * 1024

type Part = { dir: boolean; internalStream: (t: 'uint8array') => { on: (e: string, f: (x: Uint8Array) => void) => unknown; pause: () => unknown; resume: () => unknown } }
/** How large it is once opened, counted while it is unpacked and thrown away: what the file says about its own size may be a lie. */
const unpacked = (parts: Part[], most: number): Promise<number> => parts.reduce(async (was, f) => {
  const n = await was
  if (f.dir || n > most) return n
  return new Promise<number>((ok, no) => { let size = n; const s = f.internalStream('uint8array'); s.on('data', (x) => { size += x.length; if (size > most) { s.pause(); ok(size) } }); s.on('end', () => ok(size)); s.on('error', () => no(new Error('broken'))); s.resume() })
}, Promise.resolve(0))
const opened = new WeakMap<Blob, Promise<InstanceType<typeof import('jszip')>>>()
async function openZip(blob: Blob) {
  const had = opened.get(blob)
  if (had) return had
  const work = (async () => {
    const { default: JSZip } = await import('jszip')
    const zip = await JSZip.loadAsync(blob), parts = Object.values(zip.files)
    if (parts.length > 5000 || (await unpacked(parts as unknown as Part[], MAX_UNPACKED)) > MAX_UNPACKED) throw new Error('too big')
    return zip
  })()
  opened.set(blob, work)
  return work
}
/** What the file really is, or null when it is none of the kinds that are taken. */
export async function sniff(blob: Blob): Promise<{ kind: SiKind; ext: string; mime: string } | null> {
  const b = new Uint8Array(await blob.slice(0, 1024).arrayBuffer()), has = (...x: number[]) => x.every((v, i) => b[i] === v)
  const got = (kind: SiKind, ext: string) => ({ kind, ext, mime: MIME[ext] })
  if (String.fromCharCode(...b).includes('%PDF-')) return got('pdf', 'pdf')
  if (has(0xff, 0xd8, 0xff)) return got('image', 'jpg')
  if (has(0x89, 0x50, 0x4e, 0x47)) return got('image', 'png')
  if (!has(0x50, 0x4b, 0x03, 0x04)) return null
  try { const zip = await openZip(blob); return zip.file('word/document.xml') ? got('word', 'docx') : zip.file('xl/workbook.xml') ? got('excel', 'xlsx') : null } catch { return null }
}
/** Why this file is not taken, in words; null when it is fine. */
export async function siProblem(file: File): Promise<string | null> {
  const { uploadProblem } = await import('./uploadRules')
  const p = uploadProblem(file)
  if (p) return p
  if (!file.size) return 'This file is empty.'
  const real = await sniff(file), named = /\.(\w+)$/.exec(file.name)?.[1]?.toLowerCase().replace('jpeg', 'jpg')
  if (!real) return `This is not a ${named === 'docx' ? 'Word file' : named === 'xlsx' ? 'Excel file' : named === 'pdf' ? 'PDF' : 'picture'} that can be opened. Save it again and try once more.`
  return named && named !== real.ext ? `The name says ${named.toUpperCase()}, but the file is ${real.ext.toUpperCase()}. Save it again with the right name.` : null
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
/** The paragraphs and tables of a Word file, as text only. */
export async function readWord(blob: Blob, /** to look at: the letterhead and the foot of the page too */ whole = false): Promise<SiBlock[]> {
  const zip = await openZip(blob), xml = await zip.file('word/document.xml')?.async('string')
  const body = xml && new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagNameNS(W, 'body')[0]
  if (!body) throw new Error('not a Word file')
  const is = (e: Element, n: string) => e.namespaceURI === W && e.localName === n
  const boxes: SiBlock[] = [] // text boxes lie in the middle of a paragraph; they are read after it
  const text = (e: Element): string => {
    let s = ''
    for (const c of Array.from(e.children)) {
      if (c.localName === 'Fallback' || is(c, 'del') || is(c, 'moveFrom')) continue
      if (is(c, 'txbxContent')) { boxes.push(...blocks(c)); continue }
      s += is(c, 't') ? c.textContent ?? '' : is(c, 'tab') && !is(e, 'tabs') ? '\t' : is(c, 'br') || is(c, 'cr') ? '\n' : text(c)
    }
    return s
  }
  const blocks = (root: Element): SiBlock[] => {
    const out: SiBlock[] = []
    for (const c of Array.from(root.children)) {
      if (is(c, 'p')) { out.push({ t: 'p', text: text(c) }); out.push(...boxes.splice(0)) }
      else if (is(c, 'tbl')) {
        const rows = Array.from(c.children).filter((r) => is(r, 'tr')).map((r) => Array.from(r.children).filter((d) => is(d, 'tc')).flatMap((d) => {
          const span = Number(d.getElementsByTagNameNS(W, 'gridSpan')[0]?.getAttributeNS(W, 'val') ?? 1) || 1
          const t = blocks(d).map((b) => (b.t === 'p' ? b.text : b.rows.map((x) => x.join('\t')).join('\n'))).join('\n').trim()
          return [t, ...Array<string>(Math.min(span, 30) - 1).fill('')]
        }))
        out.push({ t: 'table', rows })
      } else if (is(c, 'sdt') || is(c, 'sdtContent')) out.push(...blocks(c))
    }
    return out
  }
  const part = async (re: RegExp) => (await Promise.all(zip.file(re).map((f) => f.async('string')))).flatMap((x) => { const root = new DOMParser().parseFromString(x, 'application/xml').documentElement; return root.namespaceURI === W ? blocks(root) : [] }).filter((b) => b.t === 'table' || b.text.trim())
  return whole ? [...(await part(/^word\/header\d*\.xml$/)), ...blocks(body), ...(await part(/^word\/footer\d*\.xml$/))] : blocks(body)
}
/** Pictures in a Word or Excel file are not shown in the page, so that is said. */
export const holdsPictures = async (blob: Blob): Promise<boolean> => (await openZip(blob)).file(/^(word|xl)\/media\/./).length > 0
/** Every sheet of an Excel file as a table of text. A hidden sheet is left out: whoever sent it did not see it either. */
export async function readExcel(blob: Blob): Promise<SiBlock[]> {
  await openZip(blob)
  const { readWorkbook } = await import('./xlsxBook')
  // the workbook reader names an empty heading "Column 2"; the customer wrote no such thing
  return (await readWorkbook(blob)).filter((s) => !s.hidden).map((s): SiBlock => ({ t: 'table', name: s.name, rows: [s.columns.map((c, i) => c === `Column ${i + 1}` ? '' : c), ...s.rows.map((r) => r.cells)].slice(0, 2000).map((r) => r.slice(0, 60)) })).filter((b) => b.t === 'table' && b.rows.some((r) => r.some((c) => c.trim())))
}

const HEAD = /^\W*(\d{1,2}[.)]\s*)?(SHIPPER|EXPORTER|CONSIGNOR|CONSIGNEE|(1ST |FIRST |ALSO |2ND )?NOTIFY|PORT|PLACE|FINAL|LOAD PORT|VESSEL|VSL|VOY|CONTAINER|CONT\b|CNTR|SEAL|TYPE|SIZE|(TOTAL )?(GROSS|NET|NETT|TARE|MEASUREMENT|VOLUME|PACKAGES|PKGS|NO\b|NUMBER)|CBM|MARKS|DESCRIPTION|GOODS|CARGO|COMMODITY|H\.?S\.?N?\b|PACKAGES?|PKGS?|KIND|FREIGHT|B\/?L\b|BILL|DELIVERY|TERMS|BOOKING|WEIGHT|INVOICE|QTY|QUANTITY|REMARKS?|MODE OF|RELEASE|PRE.?CARRIAGE|DATE|VGM|TEMP)/i
const isHead = (s: string) => s.length < 60 && !s.includes('\n') && HEAD.test(s.trim()) && !/:\s*\S/.test(s)
/** The same lines the PDF reader makes, so that one reader reads them all. A form with the heading at the left and its text at the right is read as a heading with the text under it. */
export function blockLines(blocks: SiBlock[]): Line[] {
  const out: Line[] = []
  let y = -10 // as high as a first page can be, so that a long sheet is still one page
  const put = (cells: { x: number; text: string }[], gap: number) => { const c = cells.filter((k) => k.text.trim()).map((k) => ({ x: k.x, text: k.text.replace(/\s+/g, ' ').trim() })); if (c.length) out.push({ y, cells: c, text: c.map((k) => k.text).join('  ') }); y -= gap }
  for (const b of blocks) {
    if (b.t === 'p') { for (const l of b.text.split('\n')) put(l.split('\t').map((text, i) => ({ x: 30 + i * 180, text })), 14); continue }
    const rows = b.rows.map((r) => r.map((c) => c.trim()))
    for (let i = 0; i < rows.length; i++) for (let j = 0; j + 1 < rows[i].length; j++) {
      const k = rows[i].findIndex((c, n) => n > j && c)
      if (!isHead(rows[i][j]) || k < 0 || isHead(rows[i][k]) || rows[i][j].includes('\n')) continue
      const got = [rows[i][j], rows[i][k]]
      rows[i][k] = ''
      for (let n = i + 1; n < rows.length && !rows[n][j] && rows[n][k] && rows[n].slice(0, j).every((c) => !c); n++) { got.push(rows[n][k]); rows[n][k] = '' }
      rows[i][j] = got.join('\n')
    }
    const n = Math.max(0, ...rows.map((r) => r.length)), at: number[] = []
    for (let j = 0, x = 30; j < n; j++) { at.push(x); x += Math.min(300, Math.max(0, ...rows.map((r) => Math.max(0, ...(r[j] ?? '').split('\n').map((l) => l.length)) * 4.5)) + 26) }
    for (const r of rows) {
      const cells = r.map((c) => c.split('\n')), h = Math.max(1, ...cells.map((c) => c.length))
      for (let l = 0; l < h; l++) put(cells.map((c, j) => ({ x: at[j], text: c[l] ?? '' })), 10)
      y -= 4
    }
    y -= 10
  }
  return out
}

/** More pages than this are not read, and that is said. */
const PAGES = 8
async function pageCount(data: ArrayBuffer): Promise<number> {
  const pdfjs = await import('pdfjs-dist'), doc = await pdfjs.getDocument({ data: data.slice(0), isEvalSupported: false }).promise, n = doc.numPages
  await doc.loadingTask.destroy()
  return n
}
/** Opens one SI and reads it, all in this browser. */
export async function readSiBlob(blob: Blob, onProgress?: (m: string) => void): Promise<{ read: SiRead; method: 'text' | 'ocr' } | { error: string }> {
  try {
    const real = await sniff(blob)
    if (!real) return { error: 'This file could not be opened.' }
    const { readSi, pageOf } = await import('./siRead')
    if (real.kind === 'word' || real.kind === 'excel') return { read: readSi(blockLines(real.kind === 'word' ? await readWord(blob) : await readExcel(blob))), method: 'text' }
    const { pdfLines, pdfPages, ocrLines } = await import('./blReader')
    const typed = blob.type === real.mime ? blob : new Blob([blob], { type: real.mime })
    if (real.kind === 'image') return { read: readSi(await ocrLines([typed], onProgress)), method: 'ocr' }
    const buf = await blob.arrayBuffer(), text = await pdfLines(buf), all = await pageCount(buf), upTo = Math.min(all, PAGES)
    // a page that is a scan has almost no text of its own: it is read as a picture, also when the other pages are typed
    const scans = Array.from({ length: upTo }, (_, i) => i + 1).filter((p) => text.filter((l) => pageOf(l) === p).map((l) => l.text).join('').replace(/\s/g, '').length < 40)
    const seen = scans.length ? await ocrLines((await pdfPages(buf, upTo)).filter((_, i) => scans.includes(i + 1)), onProgress) : []
    const lines = [...text.filter((l) => !scans.includes(pageOf(l))), ...seen.map((l) => ({ ...l, y: l.y - (scans[pageOf(l) - 1] - pageOf(l)) * 10000 }))].sort((a, b) => b.y - a.y)
    return { read: readSi(lines, all > PAGES ? [all === PAGES + 1 ? `Page ${all}` : `Pages ${PAGES + 1} to ${all}`] : []), method: scans.length ? 'ocr' : 'text' }
  } catch (e) { return { error: `This file could not be read${e instanceof Error && e.message === 'too big' ? ': it is too large once opened' : ''}.` } }
}
