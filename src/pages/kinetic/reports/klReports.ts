/**
 * P11 NVOCC reports (pure helpers, no Supabase here so the tests can import them).
 * Volumes count bookings and boxes only; there is no money in them.
 */
export interface VolRow { name: string; bookings: number; boxes: number }
export interface VolInput { date: string | null; direction: string; lane: string; customer: string; agent: string; boxes: number }

/** "2026-12" from an ISO date or dd/mm/yyyy; '' when there is no date. */
export function monthKey(d: string | null | undefined): string {
  if (!d) return ''
  const iso = /^(\d{4})-(\d{2})/.exec(d)
  if (iso) return `${iso[1]}-${iso[2]}`
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(d)
  return dmy ? `${dmy[3]}-${dmy[2]}` : ''
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Dec 2026" from "2026-12". */
export function monthLabel(k: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(k)
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : 'No date'
}

/** Group bookings by one field: months run oldest first, everything else biggest first. */
export function volumeBy(rows: VolInput[], by: 'month' | 'lane' | 'customer' | 'agent'): VolRow[] {
  const m = new Map<string, VolRow>()
  for (const r of rows) {
    const k = by === 'month' ? monthKey(r.date) : (r[by] || '').trim()
    const name = by === 'month' ? k : k || (by === 'agent' ? 'No agent' : 'Not given')
    const v = m.get(name) ?? { name, bookings: 0, boxes: 0 }
    v.bookings += 1
    v.boxes += Math.max(0, Number(r.boxes) || 0)
    m.set(name, v)
  }
  const out = [...m.values()]
  if (by === 'month') return out.sort((a, b) => (a.name || '9999').localeCompare(b.name || '9999')).map((r) => ({ ...r, name: monthLabel(r.name) }))
  return out.sort((a, b) => b.boxes - a.boxes || b.bookings - a.bookings || a.name.localeCompare(b.name))
}

/** M&R jobs per stage, in the order the work runs; unknown stages go last. */
const MNR_ORDER = ['estimate_received', 'waiting_approval', 'in_repair', 'to_recover', 'closed', 'rejected']
export function stageCounts(stages: string[]): { stage: string; n: number }[] {
  const m = new Map<string, number>()
  for (const s of stages) m.set(s, (m.get(s) ?? 0) + 1)
  const rank = (s: string) => { const i = MNR_ORDER.indexOf(s); return i < 0 ? 99 : i }
  return [...m.entries()].map(([stage, n]) => ({ stage, n })).sort((a, b) => rank(a.stage) - rank(b.stage) || a.stage.localeCompare(b.stage))
}
const STAGE_WORD: Record<string, string> = { estimate_received: 'Estimate received', waiting_approval: 'Waiting for approval', in_repair: 'In repair', to_recover: 'To recover', closed: 'Closed', rejected: 'Rejected' }
export const stageWord = (s: string) => STAGE_WORD[s] ?? s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

/* ── 18 Dec (owner's ask): box turn time, idle box days, earnings per box per month. Pure, so tests/kinetic can run them. ── */

/** One recorded box move: `out` = the box left empty (picked up from the depot, or stuffed or loaded at origin on an import); `back` = empty returned to a depot. */
export interface BoxMove { containerNo: string; day: string; kind: 'out' | 'back'; port: string }
export interface BoxTurn { containerNo: string; outOn: string; backOn: string; days: number; port: string; backPort: string }
export interface IdleSpell { containerNo: string; from: string; to: string | null; days: number; port: string }

const dayN = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000)
const portOf = (p: string | null | undefined) => String(p ?? '').trim().replace(/\s+/g, ' ').toUpperCase() || 'Port not recorded'

/**
 * Walk each box's moves in date order. A turn is the first `out` after the box was empty to the next `back`. Between a `back` and
 * the next `out` the box sat empty: that is an idle spell, counted at the port it came back to. The same move recorded twice (by
 * the booking's container dates and by a fleet move) counts once: a second `out` while the box is out, or a second `back` while it
 * is empty, is skipped.
 */
export function boxTurnsAndIdle(moves: BoxMove[]): { turns: BoxTurn[]; idle: IdleSpell[]; lastBack: Map<string, { day: string; port: string }> } {
  const by = new Map<string, BoxMove[]>()
  for (const m of moves) {
    if (!m.containerNo || !/^\d{4}-\d{2}-\d{2}/.test(m.day)) continue
    const k = m.containerNo.replace(/\s+/g, '').toUpperCase()
    const a = by.get(k) ?? []
    a.push({ ...m, containerNo: k, day: m.day.slice(0, 10), port: portOf(m.port) })
    by.set(k, a)
  }
  const turns: BoxTurn[] = []
  const idle: IdleSpell[] = []
  const lastBack = new Map<string, { day: string; port: string }>()
  for (const [no, list] of by) {
    // same day: a return comes before a pick-up (the box came back, then went out again)
    list.sort((a, b) => a.day.localeCompare(b.day) || (a.kind === b.kind ? 0 : a.kind === 'back' ? -1 : 1))
    let out: BoxMove | null = null
    let back: BoxMove | null = null
    for (const m of list) {
      if (m.kind === 'out') {
        if (out) continue
        if (back) idle.push({ containerNo: no, from: back.day, to: m.day, days: Math.max(0, dayN(m.day) - dayN(back.day)), port: back.port })
        back = null
        out = m
      } else {
        if (out) {
          turns.push({ containerNo: no, outOn: out.day, backOn: m.day, days: Math.max(0, dayN(m.day) - dayN(out.day)), port: out.port, backPort: m.port })
          out = null
          back = m
        } else if (!back) back = m
      }
    }
    if (back && !out) lastBack.set(no, { day: back.day, port: back.port })
  }
  return { turns, idle, lastBack }
}

export interface TurnRow { key: string; label: string; turns: number; avg: number; min: number; max: number }

/** Turn time grouped by the port the box went out from, or by the month it came back; months run oldest first. */
export function turnTimeBy(turns: BoxTurn[], by: 'port' | 'month'): TurnRow[] {
  const m = new Map<string, number[]>()
  for (const t of turns) {
    const k = by === 'port' ? t.port : monthKey(t.backOn)
    const a = m.get(k) ?? []
    a.push(t.days)
    m.set(k, a)
  }
  const rows = [...m.entries()].map(([key, d]) => ({
    key, label: by === 'month' ? monthLabel(key) : key, turns: d.length,
    avg: Math.round((d.reduce((s, x) => s + x, 0) / d.length) * 10) / 10, min: Math.min(...d), max: Math.max(...d),
  }))
  return by === 'month' ? rows.sort((a, b) => a.key.localeCompare(b.key)) : rows.sort((a, b) => b.turns - a.turns || a.key.localeCompare(b.key))
}

export interface IdleRow { port: string; spells: number; avg: number; totalDays: number; idleNow: number; longestNow: number }

/**
 * Idle box days per port: finished spells (back to the next pick-up) and the boxes empty today with their days so far.
 * `now` = boxes empty today (available or in M&R) with the days they have sat and the port they are at.
 */
export function idleByPort(spells: IdleSpell[], now: { containerNo: string; port: string | null; days: number }[]): IdleRow[] {
  const m = new Map<string, IdleRow & { sum: number }>()
  const row = (p: string) => {
    const k = portOf(p)
    if (!m.has(k)) m.set(k, { port: k, spells: 0, avg: 0, totalDays: 0, idleNow: 0, longestNow: 0, sum: 0 })
    return m.get(k)!
  }
  for (const s of spells) { const r = row(s.port); r.spells++; r.sum += s.days; r.totalDays += s.days }
  for (const b of now) { const r = row(b.port ?? ''); r.idleNow++; r.totalDays += b.days; r.longestNow = Math.max(r.longestNow, b.days) }
  return [...m.values()].map(({ sum, ...r }) => ({ ...r, avg: r.spells ? Math.round((sum / r.spells) * 10) / 10 : 0 }))
    .sort((a, b) => b.totalDays - a.totalDays || a.port.localeCompare(b.port))
}

export interface EarnRow { month: string; label: string; boxes: number; currency: string; sell: number; profit: number; sellPerBox: number | null; profitPerBox: number | null }

/**
 * Earnings per box per month (Admin only): each month's sell and profit for NVOCC bookings sailing that month (kl_home_money,
 * each currency on its own) divided by the boxes on those bookings. A month with no boxes shows no per-box figure.
 * Since SQL 3641 the profit leaves out bookings with something missing and says how many containers it is made on: then those count, not all.
 */
export const COUNTED_BOXES = 'Containers in the profit'
export function earningsPerBox(money: { month: string; currency: string | null; line: string; amount: number | null }[], boxesByMonth: Map<string, number>): EarnRow[] {
  const m = new Map<string, EarnRow>()
  const counted = new Map(money.filter((r) => r.line === COUNTED_BOXES).map((r) => [r.month, Number(r.amount ?? 0)]))
  for (const r of money) {
    if (r.line !== 'Sell' && r.line !== 'Profit') continue
    const cur = (r.currency ?? '').toUpperCase() || '—'
    const k = `${r.month}|${cur}`
    const boxes = counted.get(r.month) ?? boxesByMonth.get(r.month) ?? 0
    const v = m.get(k) ?? { month: r.month, label: monthLabel(r.month), boxes, currency: cur, sell: 0, profit: 0, sellPerBox: null, profitPerBox: null }
    if (r.line === 'Sell') v.sell += Number(r.amount ?? 0)
    else v.profit += Number(r.amount ?? 0)
    m.set(k, v)
  }
  return [...m.values()].map((v) => ({
    ...v, sellPerBox: v.boxes > 0 ? Math.round((v.sell / v.boxes) * 100) / 100 : null, profitPerBox: v.boxes > 0 ? Math.round((v.profit / v.boxes) * 100) / 100 : null,
  })).sort((a, b) => a.month.localeCompare(b.month) || a.currency.localeCompare(b.currency))
}
