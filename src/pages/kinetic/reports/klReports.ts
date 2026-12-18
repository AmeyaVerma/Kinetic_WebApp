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
