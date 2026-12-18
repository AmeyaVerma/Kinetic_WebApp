import { iso6346Valid } from '../../lib/klDomain'

/**
 * Fleet health (18 Dec 2026, Siddharth's grade and build-year sheets, migration 1400): box grade A/B/C, build month and age,
 * and the watch list on the Fleet page. Pure helpers, shared by the Fleet page, the map and the box page. No money anywhere.
 */
export type Grade = 'A' | 'B' | 'C'
export const GRADES: Grade[] = ['A', 'B', 'C']
export const GRADE_LABEL: Record<Grade | 'none', string> = { A: 'Grade A', B: 'Grade B', C: 'Grade C', none: 'No grade' }
export const GRADE_COLOR: Record<Grade | 'none', string> = { A: 'var(--viz-6)', B: 'var(--viz-1)', C: 'var(--viz-2)', none: 'var(--border)' }

export type AgeBand = 'under15' | '15to20' | 'over20' | 'unknown'
export const AGE_BANDS: AgeBand[] = ['under15', '15to20', 'over20', 'unknown']
export const AGE_LABEL: Record<AgeBand, string> = { under15: 'Under 15 years', '15to20': '15 to 20 years', over20: 'Over 20 years', unknown: 'Build year not known' }
export const AGE_COLOR: Record<AgeBand, string> = { under15: 'var(--viz-3)', '15to20': 'var(--viz-1)', over20: 'var(--viz-7)', unknown: 'var(--border)' }

export const FLOOR_NOTE = 'Floor (plank) repair'
/** Days a box may sit in one state before it shows on the watch list as idle. */
export const IDLE_DAYS = 90

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface HealthBox {
  containerNo: string
  grade: Grade | null
  built: number | null
  builtMonth: number | null
  conditionNote: string | null
}

export const asGrade = (v: unknown): Grade | null => (v === 'A' || v === 'B' || v === 'C' ? v : null)

/** Whole years since the build month (or the middle of the build year when the month is not known). */
export function ageYears(b: Pick<HealthBox, 'built' | 'builtMonth'>, now = new Date()): number | null {
  if (!b.built) return null
  const m = b.builtMonth ?? 7
  let y = now.getFullYear() - b.built
  if (now.getMonth() + 1 < m) y -= 1
  return Math.max(0, y)
}

export function ageBand(b: Pick<HealthBox, 'built' | 'builtMonth'>, now = new Date()): AgeBand {
  const a = ageYears(b, now)
  if (a === null) return 'unknown'
  return a < 15 ? 'under15' : a <= 20 ? '15to20' : 'over20'
}

/** "Jan 1994", or the year alone, or null. */
export function builtText(b: Pick<HealthBox, 'built' | 'builtMonth'>): string | null {
  if (!b.built) return null
  return b.builtMonth ? `${MONTHS[b.builtMonth - 1]} ${b.built}` : String(b.built)
}

export const hasFloorIssue = (b: Pick<HealthBox, 'conditionNote'>) => (b.conditionNote ?? '').toLowerCase().includes('floor')

export type WatchKey = 'floor' | 'idle' | 'noYear' | 'badNo'
export const WATCH_LABEL: Record<WatchKey, string> = {
  floor: 'Floor (plank) repair', idle: `Empty over ${IDLE_DAYS} days`, noYear: 'No build year', badNo: 'Number fails the check digit',
}
export const WATCH_KEYS: WatchKey[] = ['floor', 'idle', 'noYear', 'badNo']

/** Does a box belong on this watch line? `idleDays` is the box's days in its state, `empty` whether that state is empty in a depot. */
export function onWatch(k: WatchKey, b: HealthBox, idleDays: number | null, empty: boolean): boolean {
  switch (k) {
    case 'floor': return hasFloorIssue(b)
    case 'idle': return empty && idleDays !== null && idleDays > IDLE_DAYS
    case 'noYear': return b.grade !== null && !b.built
    case 'badNo': return !iso6346Valid(b.containerNo)
  }
}

/** A conic-gradient ring from colour and count pairs, in the order given. */
export function ringOf(parts: { color: string; n: number }[]): string {
  const total = parts.reduce((s, p) => s + p.n, 0)
  if (!total) return 'var(--border)'
  let at = 0
  const out: string[] = []
  for (const p of parts) {
    if (!p.n) continue
    const from = (at / total) * 100
    at += p.n
    out.push(`${p.color} ${from.toFixed(2)}% ${((at / total) * 100).toFixed(2)}%`)
  }
  return `conic-gradient(${out.join(', ')})`
}

export function gradeCounts(boxes: Pick<HealthBox, 'grade'>[]): Record<Grade | 'none', number> {
  const c: Record<Grade | 'none', number> = { A: 0, B: 0, C: 0, none: 0 }
  for (const b of boxes) c[b.grade ?? 'none']++
  return c
}

export function ageCounts(boxes: Pick<HealthBox, 'built' | 'builtMonth'>[], now = new Date()): Record<AgeBand, number> {
  const c: Record<AgeBand, number> = { under15: 0, '15to20': 0, over20: 0, unknown: 0 }
  for (const b of boxes) c[ageBand(b, now)]++
  return c
}

/** Boxes per build year, split by grade, for the bar chart (only boxes with a build year). */
export function builtByYear(boxes: Pick<HealthBox, 'grade' | 'built'>[]): { year: number; byGrade: Record<Grade | 'none', number>; total: number }[] {
  const m = new Map<number, Record<Grade | 'none', number>>()
  for (const b of boxes) {
    if (!b.built) continue
    const r = m.get(b.built) ?? { A: 0, B: 0, C: 0, none: 0 }
    r[b.grade ?? 'none']++
    m.set(b.built, r)
  }
  if (!m.size) return []
  const years = [...m.keys()]
  const out = []
  for (let y = Math.min(...years); y <= Math.max(...years); y++) {
    const r = m.get(y) ?? { A: 0, B: 0, C: 0, none: 0 }
    out.push({ year: y, byGrade: r, total: r.A + r.B + r.C + r.none })
  }
  return out
}

/** Average age in years, one decimal, of the boxes with a build year. */
export function averageAge(boxes: Pick<HealthBox, 'built' | 'builtMonth'>[], now = new Date()): number | null {
  const a = boxes.map((b) => ageYears(b, now)).filter((x): x is number => x !== null)
  return a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 10) / 10 : null
}
