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

async function openZip(blob: Blob) {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(blob)
  let size = 0
  for (const f of Object.values(zip.files)) size += (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0
  if (size > MAX_UNPACKED) throw new Error('too big')
  return zip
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
export async function readWord(blob: Blob): Promise<SiBlock[]> {
  const zip = await openZip(blob), xml = await zip.file('word/document.xml')?.async('string')
  const body = xml && new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagNameNS(W, 'body')[0]
  if (!body) throw new Error('not a Word file')
  const is = (e: Element, n: string) => e.namespaceURI === W && e.localName === n
  const boxes: SiBlock[] = [] // text boxes lie in the middle of a paragraph; they are read after it
  const text = (e: Element): string => {
    let s = ''
    for (const c of Array.from(e.children)) {
      if (c.localName === 'Fallback' || is(c, 'del')) continue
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
  return blocks(body)
}
/** Every sheet of an Excel file as a table of text. */
export async function readExcel(blob: Blob): Promise<SiBlock[]> {
  await openZip(blob)
  const { readWorkbook } = await import('./xlsxBook')
  // the workbook reader names an empty heading "Column 2"; the customer wrote no such thing
  return (await readWorkbook(blob)).map((s): SiBlock => ({ t: 'table', name: s.name, rows: [s.columns.map((c, i) => c === `Column ${i + 1}` ? '' : c), ...s.rows.map((r) => r.cells)].slice(0, 2000).map((r) => r.slice(0, 60)) })).filter((b) => b.t === 'table' && b.rows.some((r) => r.some((c) => c.trim())))
}

const HEAD = /^\W*(\d{1,2}[.)]\s*)?(SHIPPER|EXPORTER|CONSIGNOR|CONSIGNEE|(1ST |FIRST |ALSO |2ND )?NOTIFY|PORT|PLACE|FINAL|LOAD PORT|VESSEL|VSL|VOY|CONTAINER|CONT\b|CNTR|SEAL|TYPE|SIZE|(TOTAL )?(GROSS|NET|NETT|TARE|MEASUREMENT|VOLUME|PACKAGES|PKGS|NO\b|NUMBER)|CBM|MARKS|DESCRIPTION|GOODS|CARGO|COMMODITY|H\.?S\.?N?\b|PACKAGES?|PKGS?|KIND|FREIGHT|B\/?L\b|BILL|DELIVERY|TERMS|BOOKING|WEIGHT|INVOICE|QTY|QUANTITY|REMARKS?|MODE OF|RELEASE|PRE.?CARRIAGE|DATE)/i
const isHead = (s: string) => s.length < 60 && !s.includes('\n') && HEAD.test(s.trim()) && !/:\s*\S/.test(s)
/** The same lines the PDF reader makes, so that one reader reads them all. A form with the heading at the left and its text at the right is read as a heading with the text under it. */
export function blockLines(blocks: SiBlock[]): Line[] {
  const out: Line[] = []
  let y = -9200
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

/** Opens one SI and reads it, all in this browser. */
export async function readSiBlob(blob: Blob, onProgress?: (m: string) => void): Promise<{ read: SiRead; method: 'text' | 'ocr' } | { error: string }> {
  try {
    const real = await sniff(blob)
    if (!real) return { error: 'This file could not be opened.' }
    const { readSi } = await import('./siRead')
    if (real.kind === 'word' || real.kind === 'excel') return { read: readSi(blockLines(real.kind === 'word' ? await readWord(blob) : await readExcel(blob))), method: 'text' }
    const { pdfLines, pdfPages, ocrLines } = await import('./blReader')
    const typed = blob.type === real.mime ? blob : new Blob([blob], { type: real.mime })
    if (real.kind === 'image') return { read: readSi(await ocrLines([typed], onProgress)), method: 'ocr' }
    const buf = await blob.arrayBuffer(), lines = await pdfLines(buf)
    // a scan has almost no text of its own: its pages are read as pictures
    if (lines.map((l) => l.text).join('').replace(/\s/g, '').length >= 40) return { read: readSi(lines), method: 'text' }
    return { read: readSi(await ocrLines(await pdfPages(buf, 4), onProgress)), method: 'ocr' }
  } catch (e) { return { error: `This file could not be read${e instanceof Error && e.message === 'too big' ? ': it is too large once opened' : ''}.` } }
}
