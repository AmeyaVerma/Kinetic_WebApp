/** The sheets of an Excel as lists (My page, Tracker). Pure; tested in tests/mylists/sheets.test.mjs. */
export type ImportSheet = { name: string; heading: string; columns: string[]; rows: string[][] }

/** A cell as words: dates DD/MM/YYYY, numbers without the noise of the file (0.30000000000000004 is 0.3). */
export function cellText(v: unknown): string {
  if (v == null) return ''
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return ''
    const p = (n: number) => String(n).padStart(2, '0'), day = `${p(v.getUTCDate())}/${p(v.getUTCMonth() + 1)}/${v.getUTCFullYear()}`
    return v.getUTCHours() || v.getUTCMinutes() ? `${day} ${p(v.getUTCHours())}:${p(v.getUTCMinutes())}` : day
  }
  if (typeof v === 'number') return Number.isFinite(v) ? String(Number(v.toPrecision(15))) : ''
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  return String(v).trim()
}

/** One sheet. The column names are the first row that fills at least half of the columns; a title above it is kept as the heading. Null for an empty sheet. */
export function toSheet(name: string, data: unknown[][]): ImportSheet | null {
  const all = data.map((r) => r.map(cellText))
  // columns with nothing in them at the right side of the sheet do not count
  const width = Math.max(0, ...all.map((r) => r.reduce((w, x, j) => (x ? j + 1 : w), 0)))
  if (!width) return null
  const filled = (r: string[]) => r.filter(Boolean).length
  const most = Math.max(...all.slice(0, 40).map(filled)), first = all.findIndex((r) => filled(r) >= Math.max(1, Math.ceil(most / 2)))
  const head = Math.max(0, first), used = new Map<string, number>()
  const columns = Array.from({ length: width }, (_, j) => {
    const c = all[head]?.[j] || `Column ${j + 1}`, n = (used.get(c) ?? 0) + 1
    used.set(c, n)
    return n > 1 ? `${c} (${n})` : c
  })
  const rows = all.slice(head + 1).filter(filled).map((r) => Array.from({ length: width }, (_, j) => r[j] ?? ''))
  return { name: name.trim().slice(0, 80) || 'Sheet', heading: all.slice(0, head).filter(filled).map((r) => r.filter(Boolean).join('  ')).join('\n'), columns, rows }
}

export async function readSheets(file: File): Promise<{ sheets: ImportSheet[]; empty: string[] }> {
  const { default: readXlsxFile } = await import('read-excel-file/browser')
  const raw = (await readXlsxFile(file)) as unknown as { sheet: string; data: unknown[][] }[]
  const sheets: ImportSheet[] = [], empty: string[] = []
  for (const s of raw) { const t = toSheet(s.sheet, s.data); if (t) sheets.push(t); else empty.push(s.sheet) }
  return { sheets, empty }
}
