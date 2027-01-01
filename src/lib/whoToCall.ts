/**
 * "Who to call today" (siddharth, 31 Dec 2026): each customer has a rhythm of their own. Who is later than that rhythm has gone quiet.
 * Pure: the days come from the bookings (rpc who_to_call, SQL 4077), the calls from the person's own Sales lists.
 */
export type Shipper = { party_id: string | null; name: string; sailed: string[]; boxes: number; lanes: string[]; person: string | null; phone: string | null; email: string | null }
export type Why = 'call' | 'quiet' | 'due' | 'once'
export type Rhythm = { why: Why | null; sailings: string[]; last: string; since: number; usual: number | null }

const DAY = 86400000
const at = (d: string) => Date.parse(d.slice(0, 10))
export const between = (a: string, b: string) => Math.round((at(b) - at(a)) / DAY)
export const plus = (d: string, n: number) => new Date(at(d) + n * DAY).toISOString().slice(0, 10)

/** Bookings that sail within 3 days of each other are one shipment for the rhythm. */
export function sailings(days: string[]) {
  const out: string[] = []
  for (const d of [...new Set(days.map((x) => x.slice(0, 10)))].sort()) if (!out.length || between(out[out.length - 1], d) > 3) out.push(d)
  return out
}

/** Three sailings make a rhythm: the middle gap between them. Later than half as long again (and a week at least) is quiet; past the usual day is due. */
export function rhythm(days: string[], today: string): Rhythm | null {
  const s = sailings(days), all = days.map((x) => x.slice(0, 10)).sort(), last = all[all.length - 1]
  if (!last) return null
  const since = between(last, today), gaps = s.slice(1).map((d, i) => between(s[i], d)).sort((a, b) => a - b), m = gaps.length >> 1
  const usual = gaps.length < 2 ? null : gaps.length % 2 ? gaps[m] : Math.round((gaps[m - 1] + gaps[m]) / 2)
  const why: Why | null = since <= 0 ? null : usual === null ? (since >= 45 ? 'once' : null) : since >= Math.max(usual * 1.5, usual + 7) ? 'quiet' : since >= usual ? 'due' : null
  return { why, sailings: s, last, since, usual }
}

const TAIL = /(PRIVATE|PVT|LIMITED|LTD|LLP|LLC|FZE|FZC|FZCO|COMPANY|CO|INC|CORPORATION|CORP)$/
/** "M/S. Nitco Ltd." and "NITCO LIMITED" are one customer. */
export function nameKey(name: string) {
  let w = name.toUpperCase().replace(/^\s*(M\/S|MESSRS)\b[.\s]*/, '').replace(/&/g, ' AND ').split(/[^A-Z0-9]+/).filter(Boolean)
  while (w.length > 1 && TAIL.test(w[w.length - 1]) && w[w.length - 1].replace(TAIL, '') === '') w = w.slice(0, -1)
  return w.join('')
}

export type Listed = { id: string; company: string; last_called: string | null; last_texted: string | null; next_call: string | null }
export type Turn<C extends Listed> = { key: string; name: string; why: Why; r: Rhythm | null; shipper: Shipper | null; customer: C | null }

const ORDER: Why[] = ['call', 'quiet', 'due', 'once']
/** First the calls the person planned, then who has gone quiet (most containers first), who is due, and who shipped once or twice long ago. */
export function turns<C extends Listed>(shippers: Shipper[], customers: C[], today: string): Turn<C>[] {
  const mine = new Map<string, C[]>()
  for (const c of customers) { const k = nameKey(c.company); mine.set(k, [...(mine.get(k) ?? []), c]) }
  const out: Turn<C>[] = [], used = new Set<string>()
  for (const s of shippers) {
    const same = mine.get(nameKey(s.name)) ?? [], planned = same.find((c) => c.next_call && c.next_call <= today), r = rhythm(s.sailed, today)
    if (planned) { used.add(planned.id); out.push({ key: planned.id, name: planned.company, why: 'call', r, shipper: s, customer: planned }); continue }
    if (!r?.why) continue
    if (same.some((c) => c.next_call)) continue // a later day is planned
    if (same.some((c) => [c.last_called, c.last_texted].some((d) => d && between(d, today) < 7))) continue // spoken to this week
    out.push({ key: s.party_id ?? s.name, name: s.name, why: r.why, r, shipper: s, customer: same[0] ?? null })
  }
  for (const c of customers) if (c.next_call && c.next_call <= today && !used.has(c.id)) out.push({ key: c.id, name: c.company, why: 'call', r: null, shipper: null, customer: c })
  return out.sort((a, b) => ORDER.indexOf(a.why) - ORDER.indexOf(b.why)
    || (a.why === 'call' ? (a.customer!.next_call ?? '').localeCompare(b.customer!.next_call ?? '') : a.why === 'once' ? a.r!.since - b.r!.since : (b.shipper!.boxes - a.shipper!.boxes))
    || a.name.localeCompare(b.name))
}
