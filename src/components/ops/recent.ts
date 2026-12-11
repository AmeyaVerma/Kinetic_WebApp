/** "Recently opened" on the staff Home: the last bookings this person opened from the T2 lists, kept in this browser only. */
const KEY = 'rks.ops.recent'
export interface RecentRow { id: string; ref: string; customer: string; at: number }

export function readRecent(): RecentRow[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as RecentRow[]
    return Array.isArray(v) ? v.filter((r) => r && typeof r.id === 'string') : []
  } catch { return [] }
}

export function pushRecent(r: { id: string; ref: string; customer: string }): void {
  try {
    const rows = [{ ...r, at: Date.now() }, ...readRecent().filter((x) => x.id !== r.id)].slice(0, 12)
    localStorage.setItem(KEY, JSON.stringify(rows))
  } catch { /* storage full or blocked: nothing to keep */ }
}
