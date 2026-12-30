/**
 * Fills cells of an old Excel file (.xls, BIFF8) and leaves everything else of it as it is: dropdowns, colours, notes, formats. ODeX takes only its own .xls template.
 * Pure: bytes in, bytes out. Only cells that stand empty in the template are written.
 */
export type Cell = string | number | null | undefined
const u16 = (b: Uint8Array, p: number) => b[p] | (b[p + 1] << 8), u32 = (b: Uint8Array, p: number) => (u16(b, p) | (u16(b, p + 2) << 16)) >>> 0
const join = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of parts) { out.set(x, p); p += x.length } return out }
const rec = (type: number, body: Uint8Array) => { const o = new Uint8Array(4 + body.length); new DataView(o.buffer).setUint16(0, type, true); new DataView(o.buffer).setUint16(2, body.length, true); o.set(body, 4); return o }

/** The "Workbook" stream inside the .xls container. */
export function workbookOf(file: Uint8Array): Uint8Array {
  const size = 1 << u16(file, 30), at = (s: number) => (s + 1) * size, per = size / 4
  const fat: number[] = []
  const sectors: number[] = []; for (let i = 0; i < 109; i++) { const s = u32(file, 76 + i * 4); if (s < 0xfffffffa) sectors.push(s) }
  for (const s of sectors) for (let i = 0; i < per; i++) fat.push(u32(file, at(s) + i * 4))
  const chain = (first: number) => { const parts: Uint8Array[] = []; for (let s = first, n = 0; s < 0xfffffffa && n <= fat.length; s = fat[s], n++) parts.push(file.subarray(at(s), at(s) + size)); return join(parts) }
  const dir = chain(u32(file, 48))
  for (let p = 0; p + 128 <= dir.length; p += 128) {
    const len = u16(dir, p + 64); let name = ''; for (let i = 0; i < len / 2 - 1; i++) name += String.fromCharCode(u16(dir, p + i * 2))
    if (name === 'Workbook') return chain(u32(dir, p + 116)).slice(0, u32(dir, p + 120))
  }
  throw new Error('This is not an Excel 97-2003 file.')
}

/** A .xls container with this one stream. */
export function xlsOf(stream: Uint8Array): Uint8Array {
  const data = Math.ceil(Math.max(stream.length, 4096) / 512); let fats = 1; while (fats * 128 < data + 1 + fats) fats++
  const out = new Uint8Array(512 * (1 + fats + 1 + data)), v = new DataView(out.buffer), end = 0xfffffffe, free = 0xffffffff
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); v.setUint16(24, 0x3e, true); v.setUint16(26, 3, true); v.setUint16(28, 0xfffe, true); v.setUint16(30, 9, true); v.setUint16(32, 6, true)
  v.setUint32(44, fats, true); v.setUint32(48, fats, true); v.setUint32(56, 4096, true); v.setUint32(60, end, true); v.setUint32(68, end, true)
  for (let i = 0; i < 109; i++) v.setUint32(76 + i * 4, i < fats ? i : free, true)
  for (let i = 0; i < fats * 128; i++) v.setUint32(512 + i * 4, i < fats ? 0xfffffffd : i === fats ? end : i < fats + 1 + data ? (i === fats + data ? end : i + 1) : free, true)
  const dir = 512 * (1 + fats), entry = (n: number, name: string, type: number, child: number, first: number, size: number) => {
    const p = dir + n * 128; for (let i = 0; i < name.length; i++) v.setUint16(p + i * 2, name.charCodeAt(i), true)
    v.setUint16(p + 64, name ? name.length * 2 + 2 : 0, true); out[p + 66] = type; out[p + 67] = 1; v.setUint32(p + 68, free, true); v.setUint32(p + 72, free, true); v.setUint32(p + 76, child, true); v.setUint32(p + 116, first, true); v.setUint32(p + 120, size, true)
  }
  entry(0, 'Root Entry', 5, 1, end, 0); entry(1, 'Workbook', 2, free, fats + 1, Math.max(stream.length, 4096)); entry(2, '', 0, free, 0, 0); entry(3, '', 0, free, 0, 0)
  out.set(stream, dir + 512)
  return out
}

/** The template with `rows` written from row `top` (0 = the first row) and column 0 on. */
export function fillXls(template: Uint8Array, top: number, rows: Cell[][]): Uint8Array {
  const s = workbookOf(template), parts: Uint8Array[] = []
  const cell = (row: number, col: number, xf: number, v: Cell): Uint8Array => {
    const text = typeof v === 'string' ? v.slice(0, 4000) : '', body = new Uint8Array(typeof v === 'number' ? 14 : text ? 9 + text.length * 2 : 6), d = new DataView(body.buffer)
    d.setUint16(0, row, true); d.setUint16(2, col, true); d.setUint16(4, xf, true)
    if (typeof v === 'number') { d.setFloat64(6, v, true); return rec(0x203, body) }
    if (!text) return rec(0x201, body)
    d.setUint16(6, text.length, true); body[8] = 1; for (let i = 0; i < text.length; i++) d.setUint16(9 + i * 2, text.charCodeAt(i), true)
    return rec(0x204, body)
  }
  for (let p = 0; p + 4 <= s.length;) {
    const type = u16(s, p), len = u16(s, p + 2), b = s.subarray(p + 4, p + 4 + len), whole = s.subarray(p, p + 4 + len); p += 4 + len
    if (type === 0x20b || type === 0xd7) continue // the index of where rows stand: it would be wrong now, and Excel makes its own
    const r = len >= 6 ? u16(b, 0) : -1, line = rows[r - top], c0 = len >= 6 ? u16(b, 2) : 0
    if (line && type === 0xbe) { for (let i = 0; i < (len - 6) / 2; i++) parts.push(cell(r, c0 + i, u16(b, 4 + i * 2), line[c0 + i])); continue }
    if (line && type === 0x201 && line[c0] != null) { parts.push(cell(r, c0, u16(b, 4), line[c0])); continue }
    parts.push(whole)
    if (type === 0x0a && p >= s.length - 4) break
  }
  return xlsOf(join(parts))
}

/** Excel's number for a day (YYYY-MM-DD). */
export const excelDay = (iso: string): number => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000) + 25569
