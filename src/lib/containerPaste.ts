import { containerNoProblem } from './containerNo'
import { packagesProblem, typedNumber, weightProblem } from './boxChecks'

/**
 * A container list pasted from Excel, a mail or a stuffing report (28 Dec 2026): one container on each line with, when the sender has them, its type, seal,
 * packages and weights. The columns are found by their headings; without headings by the usual order: number, type, seal, packages, net, gross.
 * Nothing is saved here: the screen shows what was read and the person agrees.
 */
export interface PastedBox { line: number; no: string; type: string; seal: string; custom: string; packages: string; net: string; gross: string; /** why this line is left out */ problem: string | null }
type Field = 'no' | 'type' | 'seal' | 'custom' | 'packages' | 'net' | 'gross' | 'skip'

const NO = /(?<![A-Z0-9])([A-Z]{4})[\s-]?(\d{6})[\s-]?(\d)(?!\d)/gi
const TYPE = /^(20|22|40|42|45)\s?'?\s?(FT)?\s?([A-Z][A-Z0-9]{0,3}|\d{0,1})?$/i
const clean = (v: string) => v.replace(/\s+/g, ' ').trim()
/** The heading of a column. Order matters: "Custom seal" before "Seal", "Net" and "Gross" before "Container". */
const heading = (h: string): Field =>
  /customs?\b.*seal|seal.*\bcustoms?\b|^customs?$/i.test(h) ? 'custom' : /seal/i.test(h) ? 'seal' : /gross|\bgr\.?\s*w|\bg\.?\s?w/i.test(h) ? 'gross' : /\bnet|\bnt\.?\s*w|\bn\.?\s?w/i.test(h) ? 'net' : /tare|vgm|cbm|volume|\bcargo/i.test(h) ? 'skip'
  : /pack|pkg|qty|quantity|ctn|carton|pcs|pieces/i.test(h) ? 'packages' : /type|size/i.test(h) ? 'type' : /cont|cntr|box|equip/i.test(h) ? 'no' : 'skip'
/** Tabs first (Excel), then ; or |, then commas that are not inside a number, then spaces. */
function cells(line: string): string[] {
  if (/\t/.test(line)) return line.split('\t').map(clean)
  if (/[;|]/.test(line)) return line.split(/[;|]/).map(clean)
  if (/,/.test(line)) return line.split(/,(?!\d{3}(?:\D|$))/).map(clean)
  return line.trim().split(/\s+/)
}
const digits = (v: string) => { const n = typedNumber(v); return n === null || Number.isNaN(n) ? v : String(n) }

export function readBoxList(text: string): PastedBox[] {
  const out: PastedBox[] = [], seen = new Set<string>()
  let cols: Field[] | null = null
  text.split(/\r?\n/).forEach((raw, line) => {
    if (!raw.trim()) return
    // "MSCU 123456 7" and "MSCU-1234567" are one number
    const joined = raw.replace(NO, (_, a: string, b: string, c: string) => `${a}${b}${c}`.toUpperCase())
    const nos = joined.match(/(?<![A-Z0-9])[A-Z]{4}\d{7}(?!\d)/g) ?? []
    const parts = cells(joined)
    if (!nos.length) {
      const h = parts.map(heading)
      if (!cols && h.filter((x) => x !== 'skip').length > 1 && !parts.some((p) => /\d{3}/.test(p))) { cols = h; return }
      if (/^\s*(grand\s*)?total/i.test(raw) || !/\d{3}/.test(raw)) return // a total or a line of words
      const no = parts.find((p) => /^[A-Z]{3,4}[\s-]?\d{5,}/i.test(p)) ?? parts[0]
      out.push({ line, no: no.slice(0, 20), type: '', seal: '', custom: '', packages: '', net: '', gross: '', problem: containerNoProblem(no) ?? 'No container number on this line.' })
      return
    }
    const box = (no: string): PastedBox => {
      const problem = containerNoProblem(no) ?? (seen.has(no) ? 'Twice in the list.' : null)
      seen.add(no)
      return { line, no, type: '', seal: '', custom: '', packages: '', net: '', gross: '', problem }
    }
    const col = cols ? (cols as Field[]).indexOf('no') : -1, own = col >= 0 && nos.length > 1 ? nos.find((x) => parts[col]?.includes(x)) : undefined // a seal can look like a container number: the column decides
    if (nos.length > 1 && !own) { for (const no of nos) out.push(box(no)); return } // numbers alone, several on a line
    const b = box(own ?? nos[0] ?? '')
    const put = (f: Field, v: string) => { if (f !== 'skip' && f !== 'no' && v && !/^[-–—]$/.test(v)) b[f] = f === 'packages' || f === 'net' || f === 'gross' ? digits(v) : f === 'type' ? v : v.toUpperCase() }
    if (cols && /\t|[;|,]/.test(joined)) parts.forEach((v, i) => put(cols![i] ?? 'skip', v))
    else {
      const at = parts.findIndex((p) => p.includes(b.no)), rest = parts.filter((p, i) => i > at && p !== '' && !/^kgs?\.?$/i.test(p)), before = parts.slice(0, Math.max(at, 0))
      const t = rest[0] && TYPE.test(rest[0]) ? rest.shift()! : before.find((p) => TYPE.test(p) && p.length > 2) ?? ''
      put('type', t)
      const order: Field[] = rest.length >= 5 ? ['seal', 'custom', 'packages', 'net', 'gross'] : rest.length === 4 ? ['seal', 'packages', 'net', 'gross'] : rest.length === 3 ? ['seal', 'packages', 'gross'] : ['seal', 'packages']
      rest.slice(0, order.length).forEach((v, i) => put(order[i], v))
    }
    b.problem ??= packagesProblem(b.packages) ?? weightProblem(b.net, 'The net weight') ?? weightProblem(b.gross, 'The gross weight')
      ?? (typedNumber(b.net) && typedNumber(b.gross) && typedNumber(b.net)! > typedNumber(b.gross)! ? `Net ${b.net} kg is above gross ${b.gross} kg.` : null)
    out.push(b)
  })
  return out
}
/** A list with nothing but numbers on it. */
export const numbersOnly = (list: PastedBox[]): boolean => list.every((b) => !b.type && !b.seal && !b.custom && !b.packages && !b.net && !b.gross)

/** "20GP" for "20 GP", "20'GP" or "20ft gp" when that is a type of the company; blank when it is not. */
export function knownType(typed: string, types: string[]): string {
  const k = (v: string) => v.toUpperCase().replace(/FT|FEET|[^A-Z0-9]/g, '')
  return typed ? types.find((t) => k(t) === k(typed)) ?? '' : ''
}

export interface SlotRow { id: string; no: string | null; type: string | null }
export interface PastePlan { box: PastedBox; /** the row it goes on; null: a new container */ id: string | null; /** the number that is there now and would go */ was: string | null }
/**
 * Where each pasted container goes: on the row that has that number already, else on a row without a number (from the row clicked on, the same type first), else on a
 * new row. `replace`: straight down from the row clicked on, also over numbers that are there.
 */
export function planPaste(list: PastedBox[], rows: SlotRow[], from = 0, replace = false): PastePlan[] {
  const good = list.filter((b) => !b.problem), own = new Map(rows.filter((r) => r.no).map((r) => [r.no as string, r]))
  const used = new Set(good.flatMap((b) => { const r = own.get(b.no); return r ? [r.id] : [] }))
  const down = [...rows.slice(from), ...(replace ? [] : rows.slice(0, from))].filter((r) => !used.has(r.id) && (replace || !r.no))
  return good.map((box) => {
    const mine = own.get(box.no)
    if (mine) return { box, id: mine.id, was: null }
    const same = !replace && box.type ? down.findIndex((r) => (r.type ?? '').trim() === box.type) : -1
    const slot = down.splice(Math.max(same, 0), 1)[0]
    return { box, id: slot?.id ?? null, was: slot?.no ?? null }
  })
}

/** Kinetic NVOCC: the pasted containers into the booking's own list: a line that has the number is filled, then the empty lines, then new ones. */
export function pasteIntoDetails<T extends { containerNo?: string | null; containerType?: string; sealNo?: string; customSealNo?: string; noOfPkgs?: string; netWeight?: string; grossWeight?: string }>(details: T[], boxes: PastedBox[], empty: T): T[] {
  const next = [...details], norm = (v: string | null | undefined) => (v ?? '').trim().toUpperCase()
  for (const b of boxes) {
    let i = next.findIndex((r) => norm(r.containerNo) === b.no)
    if (i < 0) i = next.findIndex((r) => !norm(r.containerNo))
    if (i < 0) { next.push({ ...empty }); i = next.length - 1 }
    const kg = (v: string) => Number(v).toFixed(2)
    next[i] = { ...next[i], containerNo: b.no, ...(b.type ? { containerType: b.type } : {}), ...(b.seal ? { sealNo: b.seal } : {}), ...(b.custom ? { customSealNo: b.custom } : {}),
      ...(b.packages ? { noOfPkgs: b.packages } : {}), ...(b.net ? { netWeight: kg(b.net) } : {}), ...(b.gross ? { grossWeight: kg(b.gross) } : {}) }
  }
  return next
}
