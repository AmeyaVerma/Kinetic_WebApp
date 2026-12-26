/**
 * #36: read and write a whole Excel workbook (.xlsx) in the browser, every sheet in order, with the Excel row grouping (outline level).
 * Read: the first non-empty row of each sheet is its header; every row after it is kept in order, blank rows inside the data included
 * (trailing blank rows are dropped). Dates come out as dd/mm/yyyy, numbers as typed. Write: one sheet per tab, the header in bold,
 * grouped rows keep their level. Uses JSZip (already in the app); nothing is sent anywhere.
 */
export interface BookRow { cells: string[]; level: number }
export interface BookSheet { name: string; columns: string[]; rows: BookRow[]; /** hidden in Excel */ hidden?: boolean }

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

function parseXml(text: string): Document {
  return new DOMParser().parseFromString(text, 'application/xml')
}
const kids = (el: Element | Document, tag: string): Element[] => Array.from(el.getElementsByTagNameNS(NS_MAIN, tag))
const textOf = (el: Element): string => kids(el, 't').map((t) => t.textContent ?? '').join('')

/** Column letters of a cell reference (AB12 -> 27, 0-based). */
function colIndex(ref: string): number {
  const m = /^([A-Z]+)/.exec(ref)
  if (!m) return -1
  let n = 0
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}
function colLetters(i: number): string {
  let s = ''
  let n = i + 1
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26) }
  return s
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57])
function isDateFormat(code: string): boolean {
  const bare = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '')
  return /[dmyhs]/i.test(bare) && !/^[#0.,%E+\- ]*$/i.test(bare)
}
const pad = (n: number) => String(n).padStart(2, '0')
/** Excel serial day number to dd/mm/yyyy (and hh:mm when it carries a time). 1900 system. */
function serialToText(v: number, date1904: boolean): string {
  const ms = Math.round((v + (date1904 ? 1462 : 0) - 25569) * 86400000)
  const d = new Date(ms)
  if (Number.isNaN(d.getTime())) return String(v)
  const day = `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`
  const hasTime = Math.abs(v - Math.floor(v)) > 1e-9
  return hasTime ? `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : day
}
function numText(raw: string): string {
  const n = Number(raw)
  if (!Number.isFinite(n)) return raw
  // Excel stores 0.1+0.2 style floats; show what a person typed (15 significant digits, no trailing zeros)
  return String(Number(n.toPrecision(15)))
}

export async function readWorkbook(file: Blob): Promise<BookSheet[]> {
  const { default: JSZip } = await import('jszip')
  const zip = await JSZip.loadAsync(file)
  const read = async (path: string) => { const f = zip.file(path); return f ? f.async('string') : null }
  const wbXml = await read('xl/workbook.xml')
  if (!wbXml) throw new Error('not an xlsx')
  const wb = parseXml(wbXml)
  const date1904 = kids(wb, 'workbookPr').some((e) => ['1', 'true'].includes(e.getAttribute('date1904') ?? ''))

  const relsXml = await read('xl/_rels/workbook.xml.rels')
  const rels = new Map<string, string>()
  if (relsXml) {
    for (const r of Array.from(parseXml(relsXml).getElementsByTagName('Relationship'))) {
      let target = r.getAttribute('Target') ?? ''
      target = target.startsWith('/') ? target.slice(1) : target.startsWith('xl/') ? target : `xl/${target}`
      rels.set(r.getAttribute('Id') ?? '', target)
    }
  }

  const shared: string[] = []
  const ssXml = await read('xl/sharedStrings.xml')
  if (ssXml) for (const si of kids(parseXml(ssXml), 'si')) shared.push(textOf(si))

  // which cell styles are dates
  const dateStyle: boolean[] = []
  const stXml = await read('xl/styles.xml')
  if (stXml) {
    const st = parseXml(stXml)
    const custom = new Map<number, string>()
    for (const f of kids(st, 'numFmt')) custom.set(Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') ?? '')
    const xfs = kids(st, 'cellXfs')[0]
    if (xfs) for (const xf of kids(xfs, 'xf')) {
      const id = Number(xf.getAttribute('numFmtId') ?? 0)
      dateStyle.push(BUILTIN_DATE.has(id) || (custom.has(id) && isDateFormat(custom.get(id) ?? '')))
    }
  }

  const out: BookSheet[] = []
  for (const sh of kids(wb, 'sheet')) {
    const hide = /hidden/i.test(sh.getAttribute('state') ?? '') ? { hidden: true } : {}
    const name = sh.getAttribute('name') ?? `Sheet${out.length + 1}`
    const rid = sh.getAttributeNS(NS_REL, 'id') ?? sh.getAttribute('r:id') ?? ''
    const path = rels.get(rid)
    const xml = path ? await read(path) : null
    if (!xml) { out.push({ name, columns: [], rows: [], ...hide }); continue }
    const doc = parseXml(xml)
    const grid: { r: number; level: number; cells: string[] }[] = []
    let nextRow = 1
    for (const row of kids(doc, 'row')) {
      const r = Number(row.getAttribute('r') ?? nextRow)
      nextRow = r + 1
      const level = Math.min(7, Math.max(0, Number(row.getAttribute('outlineLevel') ?? 0) || 0))
      const cells: string[] = []
      let nextCol = 0
      for (const c of kids(row, 'c')) {
        const ref = c.getAttribute('r')
        const ci = ref ? colIndex(ref) : nextCol
        nextCol = ci + 1
        const t = c.getAttribute('t') ?? 'n'
        const vEl = kids(c, 'v')[0]
        const v = vEl?.textContent ?? ''
        let val = ''
        if (t === 's') val = shared[Number(v)] ?? ''
        else if (t === 'inlineStr') val = kids(c, 'is')[0] ? textOf(kids(c, 'is')[0]) : ''
        else if (t === 'b') val = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : v
        else if (t === 'str' || t === 'e') val = v
        else if (t === 'd') val = v.length >= 10 ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : v
        else if (v !== '') {
          const s = Number(c.getAttribute('s') ?? 0)
          val = dateStyle[s] && Number.isFinite(Number(v)) ? serialToText(Number(v), date1904) : numText(v)
        }
        if (ci >= 0) { while (cells.length < ci) cells.push(''); cells[ci] = val }
      }
      grid.push({ r, level, cells })
    }
    // rows Excel left out entirely (no <row>) are blank rows between data rows: keep them so the order and gaps match
    const full: { level: number; cells: string[] }[] = []
    let expect = grid.length ? grid[0].r : 1
    for (const g of grid) {
      while (expect < g.r && full.length) { full.push({ level: 0, cells: [] }); expect++ }
      full.push({ level: g.level, cells: g.cells }); expect = g.r + 1
    }
    const blank = (cells: string[]) => cells.every((x) => x.trim() === '')
    const head = full.findIndex((x) => !blank(x.cells))
    if (head < 0) { out.push({ name, columns: [], rows: [], ...hide }); continue }
    let body = full.slice(head + 1)
    while (body.length && blank(body[body.length - 1].cells)) body = body.slice(0, -1)
    const width = Math.max(full[head].cells.length, ...body.map((b) => b.cells.length), 1)
    const columns = Array.from({ length: width }, (_, j) => (full[head].cells[j] ?? '').trim() || `Column ${j + 1}`)
    const rows = body.map((b) => ({ level: b.level, cells: Array.from({ length: width }, (_, j) => b.cells[j] ?? '') }))
    out.push({ name, columns, rows, ...hide })
  }
  return out
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // characters XML 1.0 does not allow
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
/** A plain number Excel can add up: no leading zero (keeps codes like 007), no more than 15 digits (keeps long ids). */
const asNumber = (s: string) => /^-?(0|[1-9]\d{0,14})(\.\d{1,10})?$/.test(s.trim())

/** Sheet names Excel accepts: 31 characters, none of : \ / ? * [ ], unique in the book. */
export function safeSheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((n, i) => {
    let base = (n || `Sheet${i + 1}`).replace(/[:\\/?*[\]]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${i + 1}`
    let name = base
    let k = 2
    while (used.has(name.toLowerCase())) { const sfx = ` (${k++})`; name = base.slice(0, 31 - sfx.length) + sfx }
    used.add(name.toLowerCase())
    base = name
    return base
  })
}

export async function writeWorkbook(sheets: BookSheet[]): Promise<Blob> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const names = safeSheetNames(sheets.map((s) => s.name))
  const list = sheets.length ? sheets : [{ name: 'Sheet1', columns: [], rows: [] }]
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`)
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>${list.map((_, i) => `<sheet name="${esc(names[i] ?? `Sheet${i + 1}`)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`)
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="${NS_MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0" xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`)
  list.forEach((s, i) => {
    const cell = (v: string, r: number, c: number, bold: boolean) => {
      if (v === '') return ''
      const ref = `${colLetters(c)}${r}`
      if (!bold && asNumber(v)) return `<c r="${ref}"><v>${v.trim()}</v></c>`
      return `<c r="${ref}" t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(v)}</t></is></c>`
    }
    const maxLevel = Math.max(0, ...s.rows.map((r) => r.level))
    const rowsXml = [`<row r="1">${s.columns.map((c, j) => cell(c, 1, j, true)).join('')}</row>`]
      .concat(s.rows.map((row, k) => `<row r="${k + 2}"${row.level > 0 ? ` outlineLevel="${row.level}"` : ''}>${row.cells.map((v, j) => cell(v ?? '', k + 2, j, false)).join('')}</row>`))
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${maxLevel > 0 ? `<sheetFormatPr defaultRowHeight="15" outlineLevelRow="${maxLevel}"/>` : ''}<sheetData>${rowsXml.join('')}</sheetData></worksheet>`)
  })
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = fileName
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
