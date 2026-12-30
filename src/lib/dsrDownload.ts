import { exportMoneyDrop, logExport } from './exportLog'
import { cellNumber, numberColumns, type NumKind } from './sheetNumbers'
import { featureOn } from './features'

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
  /** Company name for the header band. */
  company?: string
  /** The company logo (a URL the browser can read). Drawn on a white chip at the left of the header band; if it cannot be read the name alone is used. */
  logoUrl?: string | null
  /** Extra lines under the heading: the filter used, the period. */
  subtitle?: string[]
  /** One entry per row: a normal row, a lane band (text in the first cell) or a totals row. Default: all normal. */
  rowKinds?: ('row' | 'band' | 'total' | 'head')[]
  /** Colours (hex, no #) for a coloured sheet such as the customer arrival sheet: navy section bands with white text. `repeatHead`: every band is followed by its own header row (kind 'head') and there is no single header at the top. */
  theme?: { head: string; band: string }
  repeatHead?: boolean
  /** F85: amounts and counts are written as numbers, totals too. Set for RKS by the downloader; the other companies' sheets are as before. */
  numbers?: boolean
  /** A report whose columns hold words and numbers under each other (the MIS): every cell that reads as a number is written as one. */
  mixed?: boolean
  /** kr/124: several tables under each other, each with its own number columns: one entry per row, used in place of the columns' own. */
  rowNums?: (NumKind | null)[][]
  /** Printed at the foot of every page: "Prepared by ..." */
  footer?: string
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const colName = (i: number) => { let n = i + 1, s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }

const CRC = (() => { const t: number[] = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })()
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

function zip(files: { name: string; data: string | Uint8Array }[], mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'): Blob {
  const enc = new TextEncoder(), parts: BlobPart[] = [], central: number[][] = []
  let offset = 0
  const u16 = (n: number) => [n & 255, (n >> 8) & 255], u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255]
  const cdir: Uint8Array[] = []
  for (const f of files) {
    const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data)
    const head = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0)])
    parts.push(head, name, data as BlobPart)
    cdir.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), name)
    offset += head.length + name.length + data.length
  }
  let size = 0
  for (const c of cdir) { parts.push(c as BlobPart); size += c.length }
  central.length = 0
  parts.push(new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(size), ...u32(offset), ...u16(0)]))
  return new Blob(parts, { type: mime })
}

/** Company name and footer for a download, from the company the person is working in. */
export function sheetBrand(companyName: string, logoUrl?: string | null): Pick<SheetSpec, 'company' | 'footer' | 'logoUrl'> {
  return { company: companyName, footer: `Prepared by ${companyName}`, logoUrl: logoUrl ?? null }
}

export interface PreparedLogo { bytes: Uint8Array; dataUrl: string; w: number; h: number }
/** Reads the logo and redraws it as a PNG on a white chip (so it shows on the green band). Returns null if it cannot be read. */
export async function prepareLogo(url: string | null | undefined): Promise<PreparedLogo | null> {
  if (!url) return null
  try {
    const blob = await (await fetch(url, { signal: AbortSignal.timeout(60_000) })).blob()
    const bmp = await createImageBitmap(blob)
    const H = 96, pad = 8, w0 = Math.round((bmp.width / bmp.height) * H)
    const W = Math.min(w0, 420)
    const c = document.createElement('canvas')
    c.width = W + pad * 2; c.height = H + pad * 2
    const g = c.getContext('2d')
    if (!g) return null
    g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, c.width, c.height)
    g.drawImage(bmp, pad, pad, W, H)
    const dataUrl = c.toDataURL('image/png')
    const bin = atob(dataUrl.split(',')[1])
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return { bytes, dataUrl, w: c.width, h: c.height }
  } catch { return null }
}

const BRAND = '047857'   // solid brand green (header band and table header)
const LANE = 'D1FAE5'    // lane band
const ALT = 'F0FDF4'     // alternate row shading
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const NUM_LABEL = /^(sr|containers?|shipments?|packages?|pkgs?|qty|quantity|count|weight|teus?)\b/i
const dateSerial = (v: string): number | null => {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(v.trim())
  if (!m) return null
  const mi = MON.findIndex((x) => x.toLowerCase() === m[2].toLowerCase())
  if (mi < 0) return null
  return Math.round((Date.UTC(+m[3], mi, +m[1]) - Date.UTC(1899, 11, 30)) / 86400000)
}

/**
 * Branded workbook (Quick Changes 6.3): a title band, the date and filter lines, a lane band per lane with a totals row, a solid header
 * row, light alternate shading, soft borders, real dates and numbers, frozen header, filter buttons, landscape and one page wide with the
 * header row repeated on every printed page. Calibri 10 throughout.
 */
export function buildXlsx(spec: SheetSpec, logo?: PreparedLogo | null): Blob {
  const n = spec.cols.length
  const logoH = 52, logoW = logo ? Math.round((logo.w / logo.h) * logoH) : 0   // pixels on the sheet (band row is 42pt = 56px)
  const kinds = spec.rowKinds ?? spec.rows.map(() => 'row' as const)
  const isNum = spec.cols.map((c) => NUM_LABEL.test(c.label.trim()))
  const nums = spec.mixed ? spec.cols.map(() => 'count' as const) : spec.numbers ? numberColumns(spec.cols.map((c) => c.label), spec.rows, kinds) : null
  // styles 13 to 18: money, money alt, plain, plain alt, total money, total count
  const numStyle = { money: [13, 14, 17], count: [4, 5, 18], plain: [15, 16, 18] } as const
  // style ids: 0 text, 1 text alt, 2 date, 3 date alt, 4 number, 5 number alt, 6 table header, 7 lane band, 8 totals, 9 title band, 10 plain line, 11 title line
  const cell = (r: number, c: number, v: string, s: number) => v === '' ? `<c r="${colName(c)}${r}" s="${s}"/>` : `<c r="${colName(c)}${r}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
  const num = (r: number, c: number, v: number, s: number) => `<c r="${colName(c)}${r}" s="${s}"><v>${v}</v></c>`
  const rows: string[] = [], merges: string[] = []
  let r = 1
  const band = (text: string, s: number, ht?: number) => {
    const cells = [cell(r, 0, text, s)]
    for (let k = 1; k < n; k++) cells.push(cell(r, k, '', s))
    rows.push(`<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells.join('')}</row>`)
    if (n > 1) merges.push(`A${r}:${colName(n - 1)}${r}`)
    r++
  }
  if (spec.company) band(spec.company, logo ? 12 : 9, logo ? 42 : 24)
  for (const [i, h] of (spec.heading ?? []).entries()) band(h, i === 0 ? 11 : 10)
  for (const h of spec.subtitle ?? []) band(h, 10)
  if (spec.company || spec.heading?.length || spec.subtitle?.length) { rows.push(`<row r="${r}"/>`); r++ }
  if (!spec.noGroups) {
    const cells: string[] = []
    let i = 0
    while (i < n) {
      let j = i
      while (j + 1 < n && spec.cols[j + 1].group === spec.cols[i].group) j++
      cells.push(cell(r, i, spec.cols[i].group, 6))
      for (let k = i + 1; k <= j; k++) cells.push(cell(r, k, '', 6))
      if (j > i) merges.push(`${colName(i)}${r}:${colName(j)}${r}`)
      i = j + 1
    }
    rows.push(`<row r="${r}">${cells.join('')}</row>`); r++
  }
  const headRow = spec.repeatHead ? r - 1 : r
  if (!spec.repeatHead) { rows.push(`<row r="${r}" ht="28" customHeight="1">${spec.cols.map((c, i) => cell(r, i, c.label, 6)).join('')}</row>`); r++ }
  let alt = false
  const colNums = nums
  spec.rows.forEach((row, ri) => {
    const kind = kinds[ri], nums = spec.rowNums?.[ri] ?? colNums
    if (kind === 'band') { alt = false; band(row[0] ?? '', 7, 20); return }
    if (kind === 'head') { rows.push(`<row r="${r}" ht="28" customHeight="1">${spec.cols.map((c, i) => cell(r, i, c.label || (row[i] ?? ''), 6)).join('')}</row>`); r++; return }
    if (kind === 'total') { rows.push(`<row r="${r}">${row.map((v, i) => { const x = nums?.[i] ? cellNumber(v) : null; return x === null ? cell(r, i, v, 8) : num(r, i, x, numStyle[nums![i]!][2]) }).join('')}</row>`); r++; return }
    alt = !alt
    const cells = row.map((v, i) => {
      const d = dateSerial(v)
      if (d !== null) return num(r, i, d, alt ? 3 : 2)
      const x = nums?.[i] ? cellNumber(v) : null
      if (x !== null) return num(r, i, x, numStyle[nums![i]!][alt ? 1 : 0])
      if (isNum[i] && /^\d{1,9}$/.test(v.trim()) && !/^0\d/.test(v.trim())) return num(r, i, Number(v), alt ? 5 : 4)
      return cell(r, i, v, alt ? 1 : 0)
    })
    rows.push(`<row r="${r}">${cells.join('')}</row>`); r++
  })
  const last = r - 1
  const widths = spec.cols.map((c, i) => Math.min(38, Math.max(c.label.length + 2, ...spec.rows.slice(0, 200).map((x, ri) => (kinds[ri] === 'row' ? (x[i] ?? '').length : 0))) + 2))
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.join('')}</sheetData>${spec.repeatHead ? '' : `<autoFilter ref="A${headRow}:${colName(n - 1)}${last}"/>`}${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L${esc(spec.footer ?? '')}&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>${logo ? '<drawing r:id="rId1"/>' : ''}</worksheet>`
  const fonts = `<fonts count="4"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>`
  const fill = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb}"/><bgColor indexed="64"/></patternFill></fill>`
  const fills = `<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill(spec.theme?.head ?? BRAND)}${fill(ALT)}${fill(spec.theme?.band ?? LANE)}</fills>`
  const borders = `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFE5E7EB"/></left><right style="thin"><color rgb="FFE5E7EB"/></right><top style="thin"><color rgb="FFE5E7EB"/></top><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border></borders>`
  const xf = (font: number, fillId: number, border: number, align: string, numFmt = 0) => `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fillId}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"${numFmt ? ' applyNumberFormat="1"' : ''}><alignment ${align}/></xf>`
  const L = 'horizontal="left" vertical="top" wrapText="1"', C = 'horizontal="center" vertical="top"', R = 'horizontal="right" vertical="top"'
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yyyy"/><numFmt numFmtId="165" formatCode="#,##0.###"/></numFmts>${fonts}${fills}${borders}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="19">${[
    xf(0, 0, 1, L), xf(0, 3, 1, L), xf(0, 0, 1, C, 164), xf(0, 3, 1, C, 164), xf(0, 0, 1, R), xf(0, 3, 1, R),
    xf(2, 2, 1, 'horizontal="center" vertical="center" wrapText="1"'), xf(spec.theme ? 2 : 1, 4, 1, spec.theme ? 'horizontal="center" vertical="center"' : 'horizontal="left" vertical="center"'), xf(1, 4, 1, L),
    xf(3, 2, 0, 'horizontal="left" vertical="center"'), xf(0, 0, 0, 'horizontal="left" vertical="center"'), xf(1, 0, 0, 'horizontal="left" vertical="center"'),
    xf(3, 2, 0, 'horizontal="right" vertical="center"'),
    xf(0, 0, 1, R, 4), xf(0, 3, 1, R, 4), xf(0, 0, 1, R, 165), xf(0, 3, 1, R, 165), xf(1, 4, 1, R, 4), xf(1, 4, 1, R),
  ].join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  const sheetName = esc(spec.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'DSR')
  const defined = `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${sheetName}'!$A$${headRow}:$${colName(n - 1)}$${last}</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">'${sheetName}'!$A$1:$${colName(n - 1)}$${last}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">'${sheetName}'!$${headRow}:$${headRow}</definedName></definedNames>`
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' + (logo ? '<Default Extension="png" ContentType="image/png"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : '') + '</Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets>${defined}</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
    { name: 'xl/styles.xml', data: styles },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
    ...(logo ? [
      { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>' },
      { name: 'xl/drawings/drawing1.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>38100</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>19050</xdr:rowOff></xdr:from><xdr:ext cx="${Math.round(logoW * 9525)}" cy="${Math.round(logoH * 9525)}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(logoW * 9525)}" cy="${Math.round(logoH * 9525)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>` },
      { name: 'xl/drawings/_rels/drawing1.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/></Relationships>' },
      { name: 'xl/media/logo.png', data: logo.bytes },
    ] : []),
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
/** W4b: leaves out the money columns (and their cells) for someone who may not export them. */
async function cutMoney(spec: SheetSpec): Promise<SheetSpec> {
  const drop = await exportMoneyDrop(spec.cols.map((c) => c.label))
  if (!drop.size) return spec
  return { ...spec, cols: spec.cols.filter((_, i) => !drop.has(i)), rows: spec.rows.map((r) => r.filter((_, i) => !drop.has(i))) }
}

/** Amounts as real numbers, so a sheet can be summed (F85): RKS, and Kinetic by the switch money_screens. */
const realNumbers = () => featureOn('money_screens')

export async function downloadXlsx(spec0: SheetSpec, filename: string): Promise<string> {
  const spec = { numbers: realNumbers(), ...(await cutMoney(spec0)) }
  if (!spec.cols.length) return 'Every column in this sheet holds money, which you may not export.'
  save(buildXlsx(spec, await prepareLogo(spec.logoUrl)), filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`)
  logExport('xlsx', filename, spec.rows.length)
  return ''
}

/** F88: the page font (Helvetica) has no rupee sign and prints a wrong character for it, so a sheet that carries one says "Rs" on the PDF. The arrow between two ports and the long minus are missing too: "to" and "-". */
export const pdfText = (s: string): string => s.replace(/₹\s*/g, 'Rs ').replace(/\s*→\s*/g, ' to ').replace(/−/g, '-')
const pdfSpec = (s: SheetSpec): SheetSpec => ({
  ...s, title: pdfText(s.title), heading: s.heading?.map(pdfText), subtitle: s.subtitle?.map(pdfText), footer: s.footer === undefined ? undefined : pdfText(s.footer),
  cols: s.cols.map((c) => ({ label: pdfText(c.label), group: pdfText(c.group) })), rows: s.rows.map((r) => r.map((x) => pdfText(String(x ?? '')))),
})
export async function downloadPdf(spec0: SheetSpec, filename: string): Promise<string> {
  const spec = await cutMoney(spec0).then(pdfSpec)
  if (!spec.cols.length) return 'Every column in this sheet holds money, which you may not export.'
  const [{ pdf, Document, Page, View, Text, Image }, { createElement: h }] = await Promise.all([import('@react-pdf/renderer'), import('react')])
  const logo = await prepareLogo(spec.logoUrl)
  const n = spec.cols.length
  const kinds = spec.rowKinds ?? spec.rows.map(() => 'row' as const)
  const wide = n > 14
  const fs = n > 20 ? 5.5 : n > 14 ? 6.5 : n > 10 ? 7.5 : 8.5
  // widths follow the longest value of each column (so long names wrap in a wide column, short columns stay narrow), then are scaled to 100%
  const raw = spec.cols.map((c, i) => Math.min(26, Math.max(6, c.label.length * 0.7, ...spec.rows.slice(0, 200).map((x, ri) => (kinds[ri] === 'row' ? (x[i] ?? '').length : 0)))))
  const sum = raw.reduce((a, b) => a + b, 0)
  // a booking number cannot wrap, and in a column narrower than itself it printed over the next one (24 Dec): each column first gets the room its longest word needs
  const longest = (v: string) => Math.max(0, ...v.split(/[\s-]+/).map((w) => w.length))
  const need = spec.cols.map((c, i) => ((Math.min(26, Math.max(longest(c.label), ...spec.rows.slice(0, 200).map((x, ri) => (kinds[ri] === 'row' ? longest(x[i] ?? '') : 0)))) * 0.62 * fs + 7) / 794) * 100)
  const needSum = need.reduce((a, b) => a + b, 0), spare = raw.map((r, i) => Math.max(0, (r / sum) * 100 - need[i])), spareSum = spare.reduce((a, b) => a + b, 0)
  const pct = raw.map((r, i) => (needSum >= 100 ? (need[i] / needSum) * 100 : spareSum ? need[i] + (spare[i] / spareSum) * (100 - needSum) : (r / sum) * 100))
  const wOf = (i: number) => `${pct[i]}%`
  const cellS = (i: number) => ({ width: wOf(i), padding: 3, fontSize: fs, borderRight: '0.5pt solid #E5E7EB' })
  const groups: { g: string; span: number; w: number }[] = []
  spec.cols.forEach((c, i) => { const l = groups[groups.length - 1]; if (l && l.g === c.group) { l.span++; l.w += pct[i] } else groups.push({ g: c.group, span: 1, w: pct[i] }) })
  let alt = false
  const body = spec.rows.map((r, ri) => {
    const kind = kinds[ri]
    if (kind === 'band') { alt = false; return h(View, { key: `b${ri}`, wrap: false, minPresenceAhead: 40, style: { backgroundColor: `#${spec.theme?.band ?? LANE}`, padding: 4, marginTop: 6, border: '0.5pt solid #E5E7EB' } }, h(Text, { style: { fontSize: fs + 1.5, fontWeight: 700, color: spec.theme ? '#FFFFFF' : '#065F46', textAlign: spec.theme ? 'center' : 'left' } }, r[0] ?? '')) }
    if (kind === 'head') return h(View, { key: `h${ri}`, wrap: false, style: { flexDirection: 'row', backgroundColor: `#${spec.theme?.head ?? BRAND}` } }, spec.cols.map((c, i) => h(Text, { key: i, style: { ...cellS(i), fontWeight: 700, color: '#FFFFFF', textAlign: 'center', borderRight: '0.5pt solid #34D399' } }, c.label || (r[i] ?? ''))))
    if (kind === 'total') return h(View, { key: `t${ri}`, wrap: false, style: { flexDirection: 'row', backgroundColor: `#${LANE}`, border: '0.5pt solid #E5E7EB' } }, r.map((v, ci) => h(Text, { key: ci, style: { ...cellS(ci), fontWeight: 700 } }, v)))
    alt = !alt
    return h(View, { key: `r${ri}`, wrap: false, style: { flexDirection: 'row', backgroundColor: alt ? `#${ALT}` : '#FFFFFF', borderBottom: '0.5pt solid #E5E7EB' } },
      r.map((v, ci) => h(Text, { key: ci, style: cellS(ci) }, v || (spec.repeatHead && !spec.cols[ci]?.label ? '' : '—'))))
  })
  const head = spec.repeatHead ? h(View, { key: 'head0' }) : h(View, { key: 'head', fixed: true }, [
    ...(spec.noGroups ? [] : [h(View, { key: 'g', style: { flexDirection: 'row', backgroundColor: spec.theme ? '#DCE3EE' : '#D1FAE5', borderBottom: '0.5pt solid #9ca3af' } },
      groups.map((g, i) => h(Text, { key: i, style: { width: `${g.w}%`, padding: 2, fontSize: fs, fontWeight: 700, textAlign: 'center', borderRight: '0.5pt solid #9ca3af' } }, g.g)))]),
    h(View, { key: 'h', style: { flexDirection: 'row', backgroundColor: `#${spec.theme?.head ?? BRAND}` } },
      spec.cols.map((c, i) => h(Text, { key: i, style: { ...cellS(i), fontWeight: 700, color: '#FFFFFF', borderRight: '0.5pt solid #34D399' } }, c.label))),
  ])
  const top = [
    ...(spec.company ? [h(View, { key: 'co', style: { backgroundColor: `#${BRAND}`, padding: 8, marginBottom: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' } }, [logo ? h(Image, { key: 'lg', src: logo.dataUrl, style: { height: 34, width: (logo.w / logo.h) * 34 } }) : null, h(Text, { key: 'nm', style: { fontSize: 14, fontWeight: 700, color: '#FFFFFF' } }, spec.company)])] : []),
    ...(spec.heading ?? []).map((t, i) => h(Text, { key: `t${i}`, style: { fontSize: i === 0 ? 12 : 8.5, fontWeight: i === 0 ? 700 : 400, marginBottom: 2 } }, t)),
    ...(spec.subtitle ?? []).map((t, i) => h(Text, { key: `s${i}`, style: { fontSize: 8.5, color: '#4B5563', marginBottom: 2 } }, t)),
    h(View, { key: 'sp', style: { height: 6 } }),
  ]
  const foot = h(View, { key: 'foot', fixed: true, style: { position: 'absolute', bottom: 14, left: 24, right: 24, flexDirection: 'row', justifyContent: 'space-between' } }, [
    h(Text, { key: 'f1', style: { fontSize: 7, color: '#6B7280' } }, spec.footer ?? ''),
    h(Text, { key: 'f2', style: { fontSize: 7, color: '#6B7280' }, render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Page ${pageNumber} of ${totalPages}` }),
  ])
  const doc = h(Document, null, h(Page, { size: wide ? 'A3' : 'A4', orientation: 'landscape', style: { padding: 24, paddingBottom: 36, fontFamily: 'Helvetica' } }, [...top, head, ...body, foot]))
  const blob = await pdf(doc as never).toBlob()
  save(blob, filename.endsWith('.pdf') ? filename : `${filename}.pdf`)
  logExport('pdf', filename, spec.rows.length)
  return ''
}

/** One .xlsx per sheet, packed in one .zip (for example one arrival sheet per lane). Same export rules as a single Excel. */
export async function downloadXlsxZip(items0: { spec: SheetSpec; filename: string }[], zipName: string): Promise<string> {
  let items = items0
  if (!items.length) return ''
  items = await Promise.all(items.map(async (it) => ({ ...it, spec: await cutMoney(it.spec) })))
  if (!items[0].spec.cols.length) return 'Every column in this sheet holds money, which you may not export.'
  const logo = await prepareLogo(items[0].spec.logoUrl)
  const files: { name: string; data: Uint8Array }[] = []
  const used = new Set<string>()
  for (const it of items) {
    let name = it.filename.endsWith('.xlsx') ? it.filename : `${it.filename}.xlsx`
    while (used.has(name)) name = name.replace(/\.xlsx$/, '_2.xlsx')
    used.add(name)
    files.push({ name, data: new Uint8Array(await buildXlsx({ numbers: realNumbers(), ...it.spec }, logo).arrayBuffer()) })
  }
  save(zip(files, 'application/zip'), zipName.endsWith('.zip') ? zipName : `${zipName}.zip`)
  logExport('xlsx', zipName, items.reduce((n, i) => n + i.spec.rows.length, 0))
  return ''
}
