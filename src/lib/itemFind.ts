/**
 * Finding an item of the Invoice items list by what people type (28 Dec): the short forms of the trade, the words in any order, brackets and commas no matter,
 * and the most likely one first. Pure; tested in tests/invoice/itemFind.test.mjs.
 */
const SHORT: Record<string, string> = {
  thc: 'terminal handling', othc: 'terminal handling', dthc: 'terminal handling', do: 'delivery order', of: 'ocean freight', bl: 'bill of lading', 'b/l': 'bill of lading', hbl: 'house bl', igm: 'igm', dnd: 'detention',
}
const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const same = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase()

/** What the short form stands for, or ''. */
export const longForm = (typed: string): string => SHORT[typed.trim().toLowerCase()] ?? ''

/** The database filter for what is typed: every word somewhere in the name, or the code, or the long name of a short form. '' = no filter. */
export function itemFilter(typed: string): string {
  const words = clean(typed).split(' ').filter(Boolean)
  if (!words.length) return ''
  const names = (ws: string[]) => (ws.length === 1 ? `name.ilike.%${ws[0]}%` : `and(${ws.map((w) => `name.ilike.%${w}%`).join(',')})`)
  const long = longForm(typed)
  return [names(words), `item_code.ilike.%${words.join('%')}%`, ...(long ? [names(long.split(' '))] : [])].join(',')
}

/** The best first: the exact name or code, the long name of a short form, names that start with the text, the text as a word of its own, then the rest by name. */
export function rankItems<T extends { name: string; item_code: string }>(rows: T[], typed: string, most: number): T[] {
  const t = clean(typed), long = longForm(typed)
  const at = (r: T): number => {
    const n = clean(r.name)
    if (!t) return 9
    if (same(r.name, typed) || r.item_code.toLowerCase() === typed.trim().toLowerCase() || n === t) return 0
    if (long && n.startsWith(long)) return 1
    if (n === t || n.startsWith(`${t} `)) return 2
    if (long && n.includes(long)) return 3
    if (n.startsWith(t)) return 4
    return ` ${n} `.includes(` ${t} `) ? 5 : n.includes(t) ? 6 : 7
  }
  return rows.map((r) => ({ r, k: at(r) })).sort((a, b) => a.k - b.k || a.r.name.localeCompare(b.r.name)).slice(0, most).map((x) => x.r)
}

/** Which row Enter takes without an arrow key: only an exact name or code, or the one row there is. Otherwise none (-1), so a wrong charge is not taken by itself. */
export function sureRow(rows: { name: string; item_code: string }[], typed: string): number {
  if (!typed.trim()) return -1
  const exact = rows.filter((r) => same(r.name, typed) || r.item_code.toLowerCase() === typed.trim().toLowerCase())
  return exact.length === 1 ? rows.indexOf(exact[0]) : rows.length === 1 ? 0 : -1
}
