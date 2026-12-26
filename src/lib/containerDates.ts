import { cleanContainerNo, shownNo } from './containerText'
import type { MnrBox } from './rksMnr'

/**
 * One date for many containers, and the CFS gate list pasted in one go (mockup 7, Siddharth 24 Dec). Wrong numbers, dates out of order and dates years
 * away are stopped before anything is saved. `cols` is the booking's own date columns in the order a container moves.
 */
export interface DateCol { key: keyof MnrBox; field: string; label: string }
/** the last day to give the empty back: not a movement, so it is not checked against the others and may lie further ahead */
export const LAST_DAY: DateCol = { key: 'free_ends_on', field: 'return_by', label: 'Last day to return' }

const at = (x: MnrBox, c: DateCol) => ((x[c.key] as string | null) ?? null)?.slice(0, 10) ?? null
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const shift = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

/** Why this date cannot go on this container, or null. Old dates are fine (Ameya, 19 Dec); more than two years back or two months ahead is a slip. */
export function dateProblem(x: MnrBox, cols: DateCol[], c: DateCol, d: string, today: string): string | null {
  const last = c.field === LAST_DAY.field
  if (d < shift(today, last ? -400 : -730) || d > shift(today, last ? 400 : 60)) return `${dmy(d)} is too far away`
  if (last) return null
  const i = cols.findIndex((k) => k.field === c.field)
  for (let k = i - 1; k >= 0; k--) { const v = at(x, cols[k]); if (v && d < v) return `${dmy(d)} is before ${cols[k].label} ${dmy(v)}` }
  for (let k = i + 1; k < cols.length; k++) { const v = at(x, cols[k]); if (v && d > v) return `${dmy(d)} is after ${cols[k].label} ${dmy(v)}` }
  return null
}

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** The date on a line: 26-12-2026, 26/12/26, 26.12.2026, 26-Dec-2026 or 2026-12-26. Day first, always. null: none printed; '': printed, but no such day. */
export function lineDate(text: string): string | '' | null {
  const u = text.toUpperCase()
  const iso = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : '' }
  let m = /(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(u); if (m) return iso(+m[1], +m[2], +m[3])
  m = /(?<!\d)(\d{1,2})[-/. ]([A-Z]{3})[A-Z]*[-/., ]+(\d{4}|\d{2})(?!\d)/.exec(u); if (m && MON.includes(m[2])) return iso(+m[3] < 100 ? 2000 + +m[3] : +m[3], MON.indexOf(m[2]) + 1, +m[1])
  m = /(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/.exec(u); if (m) return iso(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1])
  return null
}

/** Letters apart; two neighbours swapped count once. */
function apart(a: string, b: string): number {
  if (a.length !== b.length) return 9
  let n = 0
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { if (a[i] === b[i + 1] && a[i + 1] === b[i]) i++; n++ }
  return n
}

export type GateState = 'ready' | 'same' | 'replace' | 'meant' | 'fix'
export interface GateLine { /** its place in the pasted list */ i: number; no: string; date: string | null; state: GateState; why: string; id: string | null; /** the container it probably is, when the number is not on the booking */ meant: string | null }

/**
 * Read the pasted list against the booking. `fallback` is the date typed above, for a list of numbers alone. `accepted` holds what the person agreed to:
 * a pasted number -> the container it is meant to be, or a container whose date may be replaced. `problem` is the date check (Kinetic NVOCC has its own path).
 */
export function readGateList(text: string, boxes: MnrBox[], cols: DateCol[], c: DateCol, today: string, fallback: string | null, accepted: Record<string, string> = {}, problem: typeof dateProblem = dateProblem): GateLine[] {
  const by = new Map(boxes.flatMap((x) => { const n = shownNo(x.container_no); return n ? [[cleanContainerNo(n), x] as const] : [] }))
  const out: GateLine[] = [], used = new Set<string>()
  // every number on the list that is right, so a wrong one is never matched to a container that has its own line
  const NO = /[A-Z]{4}[\s-]?\d{6}[\s-]?\d(?!\d)/gi
  const listed = new Set((text.match(NO) ?? []).map(cleanContainerNo).filter((n) => by.has(n)))
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return
    const nos = [...new Set((raw.match(NO) ?? []).map(cleanContainerNo))]
    const printed = lineDate(raw.replace(NO, ' ')), date = printed === null ? fallback : printed || null
    if (!nos.length) { if (/\d{3}/.test(raw) && printed === null) out.push({ i, no: raw.trim().slice(0, 30), date: null, state: 'fix', why: 'No container number on this line', id: null, meant: null }); return }
    for (const no of nos) {
      const to = accepted[no] && by.has(accepted[no]) ? accepted[no] : no
      const x = by.get(to), line = (state: GateState, why: string, meant: string | null = null) => out.push({ i, no, date, state, why, id: x?.container_id ?? null, meant })
      if (!x) {
        // one digit off, or two neighbours swapped, and still waiting for this date; only when it can be just one container
        const near = [...by].filter(([k, v]) => !listed.has(k) && !used.has(k) && (c.field === LAST_DAY.field || !at(v, c)) && apart(k, no) === 1).map(([k]) => k)
        const one = near.length === 1 ? near[0] : null
        if (one) line('meant', `Not on this booking. Did you mean ${one}?`, one); else line('fix', 'Not on this booking')
        continue
      }
      if (used.has(to)) { line('fix', 'Twice in the list'); continue }
      used.add(to)
      if (printed === '') { line('fix', 'The date cannot be right'); continue }
      if (!date) { line('fix', 'No date on this line. Type one above the list'); continue }
      const bad = problem(x, cols, c, date, today); if (bad) { line('fix', bad); continue }
      const had = at(x, c)
      if (had === date) line('same', 'Already has this date')
      else if (had && !(c.field === LAST_DAY.field) && accepted[`replace:${to}`] === undefined) line('replace', `Has ${dmy(had)} now`)
      else line('ready', '')
    }
  })
  return out
}
