/** Reads an agent's statement in the browser: .csv and .xlsx (the old binary .xls must be saved as .xlsx or .csv first). No library: an xlsx is a zip of XML. */

export async function sha256Hex(file: Blob): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  const delim = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += ch }
    else if (ch === '"') q = true
    else if (ch === delim) { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = [] }
    else cell += ch
  }
  row.push(cell); if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function unzip(buf: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const v = new DataView(buf), u8 = new Uint8Array(buf), out = new Map<string, Uint8Array>()
  let eocd = -1
  for (let i = u8.length - 22; i >= 0 && i > u8.length - 70000; i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('This is not a valid .xlsx file.')
  const count = v.getUint16(eocd + 10, true)
  let p = v.getUint32(eocd + 16, true)
  const dec = new TextDecoder()
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true)
    const nlen = v.getUint16(p + 28, true), elen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true)
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen))
    const lnlen = v.getUint16(off + 26, true), lelen = v.getUint16(off + 28, true)
    const start = off + 30 + lnlen + lelen
    const raw = u8.subarray(start, start + csize)
    if (/^xl\/(worksheets\/sheet\d+\.xml|sharedStrings\.xml|workbook\.xml)$/.test(name)) out.set(name, method === 0 ? raw : await inflateRaw(raw))
    p += 46 + nlen + elen + clen
  }
  return out
}

const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1 }

async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const files = await unzip(buf), dec = new TextDecoder()
  const xml = (b: Uint8Array) => new DOMParser().parseFromString(dec.decode(b), 'application/xml')
  const shared: string[] = []
  const ss = files.get('xl/sharedStrings.xml')
  if (ss) for (const si of Array.from(xml(ss).getElementsByTagName('si'))) shared.push(Array.from(si.getElementsByTagName('t')).map((t) => t.textContent ?? '').join(''))
  const sheetName = [...files.keys()].filter((k) => k.startsWith('xl/worksheets/')).sort()[0]
  if (!sheetName) throw new Error('No sheet found in this file.')
  const rows: string[][] = []
  for (const r of Array.from(xml(files.get(sheetName)!).getElementsByTagName('row'))) {
    const cells: string[] = []
    for (const c of Array.from(r.getElementsByTagName('c'))) {
      const idx = colIndex(c.getAttribute('r') ?? 'A1'), t = c.getAttribute('t')
      let val = c.getElementsByTagName('v')[0]?.textContent ?? ''
      if (t === 's') val = shared[Number(val)] ?? ''
      else if (t === 'inlineStr') val = Array.from(c.getElementsByTagName('t')).map((x) => x.textContent ?? '').join('')
      cells[idx] = val
    }
    const filled = Array.from(cells, (x) => x ?? '')
    if (filled.some((x) => x.trim() !== '')) rows.push(filled)
  }
  return rows
}

export async function readStatement(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv')) return parseCsv(await file.text())
  if (name.endsWith('.xlsx')) return parseXlsx(await file.arrayBuffer())
  if (name.endsWith('.xls')) throw new Error('This is an old .xls file. Open it in Excel and save it as .xlsx or .csv, then upload that.')
  throw new Error('Upload an .xlsx or .csv statement.')
}

/** An Excel date cell is a day number (1900 system); text dates pass through as YYYY-MM-DD when they read as dates. */
export function toIsoDate(v: string): string {
  const s = (v ?? '').trim()
  if (!s) return ''
  if (/^\d{5}(\.\d+)?$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000); return d.toISOString().slice(0, 10) }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return ''
}
