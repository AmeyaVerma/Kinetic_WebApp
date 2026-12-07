import { exportRefusal, logExport } from './exportLog'

/**
 * DSR downloads (D2/D3). Same layout as the screen: a grouped header band over the column names, only the columns the person can see
 * (the columns come from what the server sent), and the rows currently shown after filters. No library: an .xlsx is a zip of XML.
 */
export interface SheetCol { label: string; group: string }
export interface SheetSpec {
  title: string
  /** Lines above the table (e.g. the customer heading and date). */
  heading?: string[]
  cols: SheetCol[]
  rows: string[][]
  /** Hide the grouped band (customer sheets have a single group). */
  noGroups?: boolean
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const colName = (i: number) => { let n = i + 1, s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }

const CRC = (() => { const t: number[] = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

function zip(files: { name: string; data: string }[]): Blob {
  const enc = new TextEncoder(), parts: BlobPart[] = [], central: number[][] = []
  let offset = 0
  const u16 = (n: number) => [n & 255, (n >> 8) & 255], u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]
  const cdir: Uint8Array[] = []
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data)
    const head = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)])
    parts.push(head, name, data)
    cdir.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name)
    offset += head.length + name.length + data.length
  }
  let size = 0
  for (const c of cdir) { parts.push(c as BlobPart); size += c.length }
  central.length = 0
  parts.push(new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(offset), ...u16(0)]))
  return new Blob(parts, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export function buildXlsx(spec: SheetSpec): Blob {
  const cell = (r: number, c: number, v: string, s: number) => v === '' ? `<c r="${colName(c)}${r}" s="${s}"/>` : `<c r="${colName(c)}${r}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
  const rows: string[] = [], merges: string[] = []
  let r = 1
  for (const h of spec.heading ?? []) { rows.push(`<row r="${r}">${cell(r, 0, h, 1)}</row>`); r++ }
  if (spec.heading?.length) r++
  if (!spec.noGroups) {
    const cells: string[] = []
    let i = 0
    while (i < spec.cols.length) {
      let j = i
      while (j + 1 < spec.cols.length && spec.cols[j + 1].group === spec.cols[i].group) j++
      cells.push(cell(r, i, spec.cols[i].group, 2))
      for (let k = i + 1; k <= j; k++) cells.push(cell(r, k, '', 2))
      if (j > i) merges.push(`${colName(i)}${r}:${colName(j)}${r}`)
      i = j + 1
    }
    rows.push(`<row r="${r}">${cells.join('')}</row>`); r++
  }
  rows.push(`<row r="${r}">${spec.cols.map((c, i) => cell(r, i, c.label, 3)).join('')}</row>`); r++
  for (const row of spec.rows) { rows.push(`<row r="${r}">${row.map((v, i) => cell(r, i, v, 0)).join('')}</row>`); r++ }
  const widths = spec.cols.map((c, i) => Math.min(40, Math.max(c.label.length, ...spec.rows.slice(0, 200).map((x) => (x[i] ?? '').length)) + 2))
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData>${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}</worksheet>`
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf fontId="0" fillId="0" borderId="0"/><xf fontId="1" fillId="0" borderId="0"/><xf fontId="1" fillId="2" borderId="0"><alignment horizontal="center"/></xf><xf fontId="1" fillId="3" borderId="0"><alignment wrapText="1"/></xf></cellXfs></styleSheet>`
  const sheetName = esc(spec.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'DSR')
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ])
}

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = filename
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/** Returns a refusal message (money columns for someone who may not export them) or '' when the file was made. */
export async function downloadXlsx(spec: SheetSpec, filename: string): Promise<string> {
  const refusal = await exportRefusal(spec.cols.map((c) => c.label))
  if (refusal) return refusal
  save(buildXlsx(spec), filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`)
  logExport('xlsx', filename, spec.rows.length)
  return ''
}

export async function downloadPdf(spec: SheetSpec, filename: string): Promise<string> {
  const refusal = await exportRefusal(spec.cols.map((c) => c.label))
  if (refusal) return refusal
  const [{ pdf, Document, Page, View, Text }, { createElement: h }] = await Promise.all([import('@react-pdf/renderer'), import('react')])
  const n = spec.cols.length
  const w = `${100 / n}%`
  const cellS = { width: w, padding: 2, fontSize: n > 18 ? 5 : n > 10 ? 6 : 8, borderRight: '0.5pt solid #d1d5db' }
  const groups: { g: string; span: number }[] = []
  for (const c of spec.cols) { const l = groups[groups.length - 1]; if (l && l.g === c.group) l.span++; else groups.push({ g: c.group, span: 1 }) }
  const rowsPerPage = 28
  const pages: string[][][] = []
  for (let i = 0; i < Math.max(spec.rows.length, 1); i += rowsPerPage) pages.push(spec.rows.slice(i, i + rowsPerPage))
  const header = () => [
    ...(spec.noGroups ? [] : [h(View, { key: 'g', style: { flexDirection: 'row', backgroundColor: '#D1FAE5', borderBottom: '0.5pt solid #9ca3af' } },
      groups.map((g, i) => h(Text, { key: i, style: { width: `${(100 / n) * g.span}%`, padding: 2, fontSize: 6, fontWeight: 700, textAlign: 'center', borderRight: '0.5pt solid #9ca3af' } }, g.g)))]),
    h(View, { key: 'h', style: { flexDirection: 'row', backgroundColor: '#F3F4F6', borderBottom: '0.5pt solid #9ca3af' } },
      spec.cols.map((c, i) => h(Text, { key: i, style: { ...cellS, fontWeight: 700 } }, c.label))),
  ]
  const doc = h(Document, null, pages.map((rows, pi) => h(Page, { key: pi, size: 'A3', orientation: 'landscape', style: { padding: 24 } }, [
    ...(pi === 0 ? (spec.heading ?? []).map((t, i) => h(Text, { key: `t${i}`, style: { fontSize: i === 0 ? 12 : 8, fontWeight: 700, marginBottom: 4 } }, t)) : []),
    ...header(),
    ...rows.map((r, ri) => h(View, { key: `r${ri}`, wrap: false, style: { flexDirection: 'row', borderBottom: '0.5pt solid #e5e7eb' } },
      r.map((v, ci) => h(Text, { key: ci, style: cellS }, v)))),
  ])))
  const blob = await pdf(doc as never).toBlob()
  save(blob, filename.endsWith('.pdf') ? filename : `${filename}.pdf`)
  logExport('pdf', filename, spec.rows.length)
  return ''
}
