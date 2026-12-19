/**
 * Kinetic strategy numbers (19 Dec 2026, "Strategy data" plan, Kinetic section). Pure functions only, so tests/kinetic can run
 * them without a database. The loader is klStrategyData.ts; the screens are in this folder.
 *
 * Rules kept here: no number is split by salesperson (there is no sales owner); money numbers come in separate functions that
 * only Admin screens call; RKS data never reaches these functions (the loader reads Kinetic NVOCC bookings only).
 */

export interface SBooking {
  id: string
  ref: string
  direction: 'Export' | 'Import' | string
  crossTrade: boolean
  bookingDate: string | null
  partyId: string | null
  partyName: string
  pol: string
  pod: string
  etd: string | null
  eta: string | null
  /** canvassing agent (the agent who sold the booking) */
  canvassAgentId: string | null
  originAgentId: string | null
  podAgentId: string | null
  businessType: 'free_hand' | 'nominated_agent' | 'nominated_hq' | null
  nominatedById: string | null
  requestSentAt: string | null
  confirmedAt: string | null
  copySentAt: string | null
  createdAt: string | null
  boxes: number
  teu: number
  freeDaysDest: number | null
  line: string | null
  boxNos: string[]
}

/** One box date on one booking (container_activity_marks). */
export interface SMark { bookingId: string; key: string; containerNo: string; day: string; enteredAt: string | null; by: string | null }

export interface SEnquiry {
  id: string; date: string; receivedAt: string | null; status: 'Open' | 'Won' | 'Lost'; customerId: string | null; customer: string
  pol: string; pod: string; agentId: string | null; agent: string; boxes: number; lossReason: string | null; lostTo: string | null
  quoted: number | null; wanted: number | null; source: string | null; quoteVersion: number; bookingId: string | null
}

export const DAY = 86_400_000
export const dayN = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY)
export const istToday = (now = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(now))
const r1 = (n: number) => Math.round(n * 10) / 10
export const avg = (a: number[]) => (a.length ? r1(a.reduce((s, x) => s + x, 0) / a.length) : null)
export const median = (a: number[]) => {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y)
  const m = Math.floor(s.length / 2)
  return r1(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2)
}
export const portKey = (p: string | null | undefined) => String(p ?? '').trim().replace(/\s+/g, ' ').toUpperCase().replace(/ PORT SEZ$| PORT$/, '') || 'Port not recorded'
export const laneKey = (b: Pick<SBooking, 'pol' | 'pod'>) => `${portKey(b.pol)} → ${portKey(b.pod)}`
export const customerKey = (b: Pick<SBooking, 'partyId' | 'partyName'>) => b.partyId || `name:${b.partyName.trim().toUpperCase()}`
/** The day a booking counts in: ETD (sailing), else the booking date. */
export const bookingDay = (b: Pick<SBooking, 'etd' | 'bookingDate'>) => (b.etd ?? b.bookingDate ?? '').slice(0, 10)
export const monthOf = (d: string | null | undefined) => (d && /^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : '')
export const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : null)

export interface Period { from: string; to: string }
/** The same length of time just before a period, for "up or down" figures. */
export function priorPeriod(p: Period): Period {
  const len = dayN(p.to) - dayN(p.from) + 1
  const to = new Date((dayN(p.from) - 1) * DAY).toISOString().slice(0, 10)
  const from = new Date((dayN(p.from) - len) * DAY).toISOString().slice(0, 10)
  return { from, to }
}
export const inPeriod = (d: string, p: Period) => !!d && d >= p.from && d <= p.to

/* ── Volume ─────────────────────────────────────────────────────────────────────────────────────────────── */

export interface Vol { bookings: number; boxes: number; teu: number }
export function volume(rows: SBooking[]): Vol {
  return rows.reduce((v, b) => ({ bookings: v.bookings + 1, boxes: v.boxes + b.boxes, teu: v.teu + b.teu }), { bookings: 0, boxes: 0, teu: 0 })
}

export interface MonthVol extends Vol { month: string }
export function volumeByMonth(rows: SBooking[]): MonthVol[] {
  const m = new Map<string, MonthVol>()
  for (const b of rows) {
    const k = monthOf(bookingDay(b))
    if (!k) continue
    const v = m.get(k) ?? { month: k, bookings: 0, boxes: 0, teu: 0 }
    v.bookings++; v.boxes += b.boxes; v.teu += b.teu
    m.set(k, v)
  }
  return [...m.values()].sort((a, b) => a.month.localeCompare(b.month))
}

export interface Mover { key: string; label: string; now: number; before: number; change: number }
/** Boxes per customer, lane or agent in a period against the period before; biggest gains first, then biggest drops. */
export function movers(rows: SBooking[], p: Period, by: (b: SBooking) => { key: string; label: string } | null): { up: Mover[]; down: Mover[] } {
  const before = priorPeriod(p)
  const m = new Map<string, Mover>()
  for (const b of rows) {
    const d = bookingDay(b)
    const inNow = inPeriod(d, p), inBefore = inPeriod(d, before)
    if (!inNow && !inBefore) continue
    const k = by(b)
    if (!k) continue
    const v = m.get(k.key) ?? { key: k.key, label: k.label, now: 0, before: 0, change: 0 }
    if (inNow) v.now += b.boxes
    else v.before += b.boxes
    m.set(k.key, v)
  }
  const all = [...m.values()].map((v) => ({ ...v, change: v.now - v.before }))
  return {
    up: all.filter((v) => v.change > 0).sort((a, b) => b.change - a.change).slice(0, 5),
    down: all.filter((v) => v.change < 0).sort((a, b) => a.change - b.change).slice(0, 5),
  }
}

/* ── Customers ─────────────────────────────────────────────────────────────────────────────────────────── */

export interface CustomerRhythm {
  key: string; name: string; partyId: string | null; bookings: number; boxes: number; first: string; last: string
  /** average days between bookings (null with one booking) */
  usualGap: number | null
  sinceLast: number
  /** past 1.5 times their usual gap */
  drifting: boolean
}
export function customerRhythm(rows: SBooking[], today: string): CustomerRhythm[] {
  const m = new Map<string, SBooking[]>()
  for (const b of rows) {
    if (!b.partyName.trim() && !b.partyId) continue
    const k = customerKey(b)
    m.set(k, [...(m.get(k) ?? []), b])
  }
  const out: CustomerRhythm[] = []
  for (const [k, list] of m) {
    const days = [...new Set(list.map((b) => (b.bookingDate ?? '').slice(0, 10)).filter(Boolean))].sort()
    if (!days.length) continue
    const gaps = days.slice(1).map((d, i) => dayN(d) - dayN(days[i]))
    const usualGap = avg(gaps)
    const sinceLast = dayN(today) - dayN(days[days.length - 1])
    out.push({
      key: k, name: list[0].partyName || 'Not named', partyId: list[0].partyId, bookings: list.length, boxes: list.reduce((s, b) => s + b.boxes, 0),
      first: days[0], last: days[days.length - 1], usualGap, sinceLast, drifting: usualGap != null && usualGap > 0 && sinceLast > usualGap * 1.5,
    })
  }
  return out.sort((a, b) => b.boxes - a.boxes || a.name.localeCompare(b.name))
}

/** Boxes a month a customer gives us: boxes booked in the last 12 months ÷ months since their first booking in that window (max 12). */
export function givenPerMonth(rows: SBooking[], today: string): number | null {
  const from = dayN(today) - 365
  const recent = rows.filter((b) => b.bookingDate && dayN(b.bookingDate) >= from)
  if (!recent.length) return null
  const first = Math.min(...recent.map((b) => dayN(b.bookingDate!)))
  const months = Math.min(12, Math.max(1, Math.ceil((dayN(today) - first + 1) / 30.4)))
  return r1(recent.reduce((s, b) => s + b.boxes, 0) / months)
}
export const shareOfWallet = (given: number | null, capacity: number | null | undefined) =>
  given == null || !capacity ? null : Math.min(100, Math.round((given / capacity) * 100))

/** Customers' share of all boxes: top 1 and top 5. */
export function concentration(rows: SBooking[]): { top1: number | null; top5: number | null } {
  const m = new Map<string, number>()
  for (const b of rows) m.set(customerKey(b), (m.get(customerKey(b)) ?? 0) + b.boxes)
  const total = [...m.values()].reduce((s, x) => s + x, 0)
  const sorted = [...m.values()].sort((a, b) => b - a)
  return { top1: pct(sorted[0] ?? 0, total), top5: pct(sorted.slice(0, 5).reduce((s, x) => s + x, 0), total) }
}

/* ── Funnel (enquiries, Admin only) ────────────────────────────────────────────────────────────────────────── */

export interface Funnel { enquiries: number; open: number; won: number; lost: number; winRate: number | null; bookings: number; reasons: { reason: string; n: number }[]; lostTo: { name: string; n: number }[]; sources: { source: string; n: number }[]; priceGap: number | null; requotes: number | null }
export function funnel(enq: SEnquiry[], bookingsInPeriod: number): Funnel {
  const won = enq.filter((e) => e.status === 'Won').length
  const lost = enq.filter((e) => e.status === 'Lost')
  const count = (vals: (string | null)[]) => {
    const m = new Map<string, number>()
    for (const v of vals) if (v) m.set(v, (m.get(v) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }
  const gaps = lost.filter((e) => e.lossReason === 'rate' && e.quoted && e.wanted).map((e) => ((e.quoted! - e.wanted!) / e.wanted!) * 100)
  const wonVersions = enq.filter((e) => e.status === 'Won').map((e) => e.quoteVersion)
  return {
    enquiries: enq.length, open: enq.filter((e) => e.status === 'Open').length, won, lost: lost.length,
    winRate: pct(won, won + lost.length), bookings: bookingsInPeriod,
    reasons: count(lost.map((e) => e.lossReason)).map(([reason, n]) => ({ reason, n })),
    lostTo: count(lost.map((e) => e.lostTo)).map(([name, n]) => ({ name, n })),
    sources: count(enq.map((e) => e.source)).map(([source, n]) => ({ source, n })),
    priceGap: avg(gaps), requotes: avg(wonVersions),
  }
}
export function winRateBy(enq: SEnquiry[], key: (e: SEnquiry) => string): { key: string; won: number; lost: number; open: number; winRate: number | null; topReason: string | null }[] {
  const m = new Map<string, SEnquiry[]>()
  for (const e of enq) m.set(key(e), [...(m.get(key(e)) ?? []), e])
  return [...m.entries()].map(([k, list]) => {
    const won = list.filter((e) => e.status === 'Won').length
    const lostL = list.filter((e) => e.status === 'Lost')
    const rc = new Map<string, number>()
    for (const e of lostL) if (e.lossReason) rc.set(e.lossReason, (rc.get(e.lossReason) ?? 0) + 1)
    const top = [...rc.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
    return { key: k, won, lost: lostL.length, open: list.filter((e) => e.status === 'Open').length, winRate: pct(won, won + lostL.length), topReason: top }
  }).sort((a, b) => b.won + b.lost - (a.won + a.lost) || a.key.localeCompare(b.key))
}
export const enquiryLane = (e: Pick<SEnquiry, 'pol' | 'pod'>) => `${portKey(e.pol)} → ${portKey(e.pod)}`

/* ── Speed ──────────────────────────────────────────────────────────────────────────────────────────────── */

const hoursBetween = (a: string | null, b: string | null) => {
  if (!a || !b) return null
  const h = (Date.parse(b) - Date.parse(a)) / 3_600_000
  return Number.isFinite(h) && h >= 0 ? r1(h) : null
}
/** Carrier confirmation lag in hours (request sent → confirmation received). */
export const confirmLagHours = (b: SBooking) => hoursBetween(b.requestSentAt, b.confirmedAt)
/** Booking turnaround in hours (booking made in the ERP → booking copy sent to the customer). */
export const copyTurnaroundHours = (b: SBooking) => hoursBetween(b.requestSentAt ?? b.createdAt, b.copySentAt)
export function speed(rows: SBooking[]): { confirmLag: number | null; confirmLagN: number; copyTurn: number | null; copyTurnN: number } {
  const lag = rows.map(confirmLagHours).filter((x): x is number => x != null)
  const turn = rows.map(copyTurnaroundHours).filter((x): x is number => x != null)
  return { confirmLag: median(lag), confirmLagN: lag.length, copyTurn: median(turn), copyTurnN: turn.length }
}

/* ── Boxes on bookings: free days used, trade imbalance, transit ───────────────────────────────────────────── */

/** Per booking box: discharged → empty returned at the POD, against the free days given there. */
export interface FreeUse { bookingId: string; containerNo: string; used: number; given: number; onTime: boolean }
export function freeDaysUsed(rows: SBooking[], marks: SMark[]): FreeUse[] {
  const by = new Map(rows.map((b) => [b.id, b]))
  const dis = new Map<string, string>(), back = new Map<string, string>()
  for (const m of marks) {
    const k = `${m.bookingId}|${m.containerNo}`
    if (m.key === 'discharge') dis.set(k, m.day)
    if (m.key === 'empty_return') back.set(k, m.day)
  }
  const out: FreeUse[] = []
  for (const [k, d] of dis) {
    const r = back.get(k)
    const [bid, no] = k.split('|')
    const b = by.get(bid)
    if (!r || !b || b.freeDaysDest == null) continue
    const used = Math.max(0, dayN(r) - dayN(d) + 1)
    out.push({ bookingId: bid, containerNo: no, used, given: b.freeDaysDest, onTime: used <= b.freeDaysDest })
  }
  return out
}
export function freeUseSummary(list: FreeUse[]): { boxes: number; usedAvg: number | null; givenAvg: number | null; usedPct: number | null; onTimePct: number | null } {
  const used = list.reduce((s, x) => s + x.used, 0), given = list.reduce((s, x) => s + x.given, 0)
  return { boxes: list.length, usedAvg: avg(list.map((x) => x.used)), givenAvg: avg(list.map((x) => x.given)), usedPct: pct(used, given), onTimePct: pct(list.filter((x) => x.onTime).length, list.length) }
}

/** Full boxes out of each port (as POL) and into each port (as POD), with the difference: positive = more full boxes arrive than leave. */
export interface PortBalance { port: string; out: number; in: number; balance: number }
export function tradeImbalance(rows: SBooking[]): PortBalance[] {
  const m = new Map<string, PortBalance>()
  const row = (p: string) => { const k = portKey(p); if (!m.has(k)) m.set(k, { port: k, out: 0, in: 0, balance: 0 }); return m.get(k)! }
  for (const b of rows) { row(b.pol).out += b.boxes; row(b.pod).in += b.boxes }
  return [...m.values()].map((r) => ({ ...r, balance: r.in - r.out })).sort((a, b) => Math.abs(b.balance) - Math.abs(a.balance) || a.port.localeCompare(b.port))
}

/** Sailed → discharged, per booking (days). */
export function transitDays(b: SBooking): number | null {
  if (!b.etd || !b.eta) return null
  const d = dayN(b.eta) - dayN(b.etd)
  return d >= 0 ? d : null
}

/* ── Lanes ──────────────────────────────────────────────────────────────────────────────────────────────── */

export interface LaneRow {
  lane: string; pol: string; pod: string; bookings: number; boxes: number; teu: number; months: { month: string; boxes: number }[]
  lastMonth: number; monthBefore: number; transitAvg: number | null; polBalance: number; podBalance: number
  customers: number; won: number; lost: number; winRate: number | null; priceGap: number | null
}
export function lanes(rows: SBooking[], enq: SEnquiry[], months: string[]): LaneRow[] {
  const bal = new Map(tradeImbalance(rows).map((r) => [r.port, r.balance]))
  const m = new Map<string, SBooking[]>()
  for (const b of rows) m.set(laneKey(b), [...(m.get(laneKey(b)) ?? []), b])
  const eBy = new Map<string, SEnquiry[]>()
  for (const e of enq) eBy.set(enquiryLane(e), [...(eBy.get(enquiryLane(e)) ?? []), e])
  const keys = new Set([...m.keys(), ...eBy.keys()])
  const last = months[months.length - 1], before = months[months.length - 2]
  return [...keys].map((lane) => {
    const list = m.get(lane) ?? []
    const e = eBy.get(lane) ?? []
    const [pol, pod] = lane.split(' → ')
    const per = months.map((month) => ({ month, boxes: list.filter((b) => monthOf(bookingDay(b)) === month).reduce((s, b) => s + b.boxes, 0) }))
    const f = funnel(e, list.length)
    return {
      lane, pol, pod, bookings: list.length, boxes: list.reduce((s, b) => s + b.boxes, 0), teu: list.reduce((s, b) => s + b.teu, 0), months: per,
      lastMonth: per.find((x) => x.month === last)?.boxes ?? 0, monthBefore: per.find((x) => x.month === before)?.boxes ?? 0,
      transitAvg: avg(list.map(transitDays).filter((x): x is number => x != null)),
      polBalance: bal.get(pol) ?? 0, podBalance: bal.get(pod) ?? 0,
      customers: new Set(list.map(customerKey)).size, won: f.won, lost: f.lost, winRate: f.winRate, priceGap: f.priceGap,
    }
  }).sort((a, b) => b.boxes - a.boxes || b.won + b.lost - (a.won + a.lost) || a.lane.localeCompare(b.lane))
}

/** The last n calendar months ending with the month of `today`, oldest first ("2026-07"). */
export function lastMonths(today: string, n: number): string[] {
  const y = Number(today.slice(0, 4)), mo = Number(today.slice(5, 7))
  return Array.from({ length: n }, (_, i) => {
    const t = y * 12 + (mo - 1) - (n - 1 - i)
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
  })
}

/* ── Agents ─────────────────────────────────────────────────────────────────────────────────────────────── */

export interface AgentCard {
  agentId: string
  canvassedExport: number; canvassedImport: number; canvassedBoxes: number
  originBookings: number; podBookings: number; nominated: number
  /** box dates entered on bookings this agent handles: days between the day it happened and the day it was typed */
  reportLagAvg: number | null; reportLagN: number
  /** turns of boxes that went out from this agent's ports */
  turnAvg: number | null; turnN: number
  confirmLag: number | null
}
export interface STurn { containerNo: string; outOn: string; backOn: string; days: number; port: string }
/** marks typed by a person (not loaded from a sheet or the old software) count for the reporting lag */
export const typedMark = (m: SMark) => !!m.enteredAt && !/^(old software|inventory master|sql)/i.test(m.by ?? '')
export function agentCard(agentId: string, rows: SBooking[], marks: SMark[], turns: STurn[], agentPorts: string[]): AgentCard {
  const canv = rows.filter((b) => b.canvassAgentId === agentId)
  const handles = rows.filter((b) => b.originAgentId === agentId || b.podAgentId === agentId)
  const ids = new Set(handles.map((b) => b.id))
  const lags = marks.filter((m) => ids.has(m.bookingId) && typedMark(m)).map((m) => Math.max(0, dayN(m.enteredAt!) - dayN(m.day)))
  const ports = new Set(agentPorts.map(portKey))
  const t = turns.filter((x) => ports.has(portKey(x.port)))
  const conf = handles.map(confirmLagHours).filter((x): x is number => x != null)
  return {
    agentId,
    canvassedExport: canv.filter((b) => b.direction !== 'Import').length, canvassedImport: canv.filter((b) => b.direction === 'Import').length,
    canvassedBoxes: canv.reduce((s, b) => s + b.boxes, 0),
    originBookings: rows.filter((b) => b.originAgentId === agentId).length, podBookings: rows.filter((b) => b.podAgentId === agentId).length,
    nominated: rows.filter((b) => b.nominatedById === agentId).length,
    reportLagAvg: avg(lags), reportLagN: lags.length, turnAvg: avg(t.map((x) => x.days)), turnN: t.length, confirmLag: median(conf),
  }
}

/* ── Fleet ──────────────────────────────────────────────────────────────────────────────────────────────── */

export interface SBox { containerNo: string; port: string | null; depot: string | null; group: string; grade: string | null; lastMoveDay: string | null; onBooking: boolean }
export interface FleetPortRow { port: string; total: number; byGroup: Record<string, number>; grades: Record<string, number>; idleNow: number; idleLong: number; noMove30: number; turnAvg: number | null; balance: number }
export function fleetByPortBoard(boxes: SBox[], idleNow: { containerNo: string; port: string | null; days: number }[], turns: STurn[], balance: PortBalance[], today: string, idleDays = 15): FleetPortRow[] {
  const m = new Map<string, FleetPortRow>()
  const row = (p: string | null) => {
    const k = portKey(p)
    if (!m.has(k)) m.set(k, { port: k, total: 0, byGroup: {}, grades: {}, idleNow: 0, idleLong: 0, noMove30: 0, turnAvg: null, balance: 0 })
    return m.get(k)!
  }
  for (const b of boxes) {
    if (b.group === 'Out of fleet') continue
    const r = row(b.port)
    r.total++
    r.byGroup[b.group] = (r.byGroup[b.group] ?? 0) + 1
    const g = b.grade || 'Not graded'
    r.grades[g] = (r.grades[g] ?? 0) + 1
    if (noMoveFor(b, today) >= 30) r.noMove30++
  }
  for (const i of idleNow) { const r = row(i.port); r.idleNow++; if (i.days >= idleDays) r.idleLong++ }
  const tBy = new Map<string, number[]>()
  for (const t of turns) tBy.set(portKey(t.port), [...(tBy.get(portKey(t.port)) ?? []), t.days])
  for (const [p, d] of tBy) row(p).turnAvg = avg(d)
  for (const b of balance) if (m.has(b.port)) m.get(b.port)!.balance = b.balance
  return [...m.values()].filter((r) => r.total > 0 || r.turnAvg != null).sort((a, b) => b.total - a.total || a.port.localeCompare(b.port))
}
/** Days since the box last moved (no move recorded: counted from nothing, so 0). */
export const noMoveFor = (b: Pick<SBox, 'lastMoveDay' | 'group'>, today: string) => (b.lastMoveDay && b.group !== 'On water' ? Math.max(0, dayN(today) - dayN(b.lastMoveDay)) : 0)

/* ── Admin home alerts ──────────────────────────────────────────────────────────────────────────────────── */

export interface StrategyAlert { kind: 'drift' | 'agent_lag' | 'win_drop' | 'wallet_drop' | 'idle_port' | 'no_move'; text: string; link?: string }
export function strategyAlerts(input: {
  rhythm: CustomerRhythm[]; rows: SBooking[]; enq: SEnquiry[]; capacity: Map<string, number | null>; fleet: FleetPortRow[]; boxes: SBox[]
  idleLimit: { boxes: number; days: number }; today: string; agentName: (id: string) => string
}): StrategyAlert[] {
  const out: StrategyAlert[] = []
  const { today } = input
  for (const c of input.rhythm.filter((x) => x.drifting).slice(0, 5)) {
    out.push({ kind: 'drift', text: `${c.name} last booked ${c.sinceLast} days ago; they usually book every ${Math.round(c.usualGap ?? 0)} days.`, link: c.partyId ? `/master/parties/${c.partyId}?tab=account` : undefined })
  }
  // agent lag: last 30 days against the 3 months before, doubled or more
  const t = dayN(today)
  const lagIn = (agentId: string, from: number, to: number) => median(input.rows.filter((b) => (b.originAgentId === agentId || b.podAgentId === agentId) && b.requestSentAt && dayN(b.requestSentAt) > from && dayN(b.requestSentAt) <= to).map(confirmLagHours).filter((x): x is number => x != null))
  const agents = new Set(input.rows.flatMap((b) => [b.originAgentId, b.podAgentId]).filter((x): x is string => !!x))
  for (const a of agents) {
    const now = lagIn(a, t - 30, t), before = lagIn(a, t - 120, t - 30)
    if (now != null && before != null && before > 0 && now >= before * 2) out.push({ kind: 'agent_lag', text: `${input.agentName(a)} takes ${now} hours to confirm, against ${before} hours over the 3 months before.` })
  }
  // lane win rate: last 30 days against the 90 before, down 20 points or more
  const recent = input.enq.filter((e) => dayN(e.date) > t - 30), older = input.enq.filter((e) => dayN(e.date) <= t - 30 && dayN(e.date) > t - 120)
  const olderBy = new Map(winRateBy(older, enquiryLane).map((r) => [r.key, r]))
  for (const r of winRateBy(recent, enquiryLane)) {
    const o = olderBy.get(r.key)
    if (r.winRate != null && o?.winRate != null && o.winRate - r.winRate >= 20) out.push({ kind: 'win_drop', text: `Win rate on ${r.key} fell to ${r.winRate}% from ${o.winRate}%.` })
  }
  // share of wallet: last 3 months against the 3 before
  for (const c of input.rhythm) {
    const cap = c.partyId ? input.capacity.get(c.partyId) : null
    if (!cap) continue
    const mine = input.rows.filter((b) => customerKey(b) === c.key && b.bookingDate)
    const now = mine.filter((b) => dayN(b.bookingDate!) > t - 91).reduce((s, b) => s + b.boxes, 0) / 3
    const before = mine.filter((b) => dayN(b.bookingDate!) <= t - 91 && dayN(b.bookingDate!) > t - 182).reduce((s, b) => s + b.boxes, 0) / 3
    const sNow = shareOfWallet(now, cap), sBefore = shareOfWallet(before, cap)
    if (sNow != null && sBefore != null && sBefore - sNow >= 10) out.push({ kind: 'wallet_drop', text: `${c.name}: our share of their boxes fell to ${sNow}% from ${sBefore}%.` })
  }
  for (const p of input.fleet) {
    if (p.idleLong >= input.idleLimit.boxes) out.push({ kind: 'idle_port', text: `${p.port}: ${p.idleLong} boxes idle ${input.idleLimit.days} days or more (limit ${input.idleLimit.boxes}).`, link: '/fleet?view=board' })
  }
  const still = input.boxes.filter((b) => b.group !== 'Out of fleet' && noMoveFor(b, today) >= 30)
  if (still.length) out.push({ kind: 'no_move', text: `${still.length} box${still.length === 1 ? '' : 'es'} with no move for 30 days or more.`, link: '/fleet?view=board' })
  return out
}

/* ── Money (Admin only screens call these) ─────────────────────────────────────────────────────────────── */

export interface SCharge { bookingId: string; type: 'sell' | 'buy' | string; amount: number; currency: string }
export interface GpRow { key: string; currency: string; sell: number; buy: number; gp: number; boxes: number; gpPerBox: number | null; buyPerBox: number | null }
/** Sell − buy from the booking's charge lines, per group and currency, with the boxes on bookings that have any charge. */
export function gpBy(rows: SBooking[], charges: SCharge[], key: (b: SBooking) => string): GpRow[] {
  const by = new Map(rows.map((b) => [b.id, b]))
  const m = new Map<string, GpRow & { ids: Set<string> }>()
  for (const c of charges) {
    const b = by.get(c.bookingId)
    if (!b) continue
    const cur = (c.currency || '—').toUpperCase()
    const k = `${key(b)}|${cur}`
    const v = m.get(k) ?? { key: key(b), currency: cur, sell: 0, buy: 0, gp: 0, boxes: 0, gpPerBox: null, buyPerBox: null, ids: new Set<string>() }
    if (c.type === 'sell') v.sell += c.amount
    else if (c.type === 'buy') v.buy += c.amount
    if (!v.ids.has(b.id)) { v.ids.add(b.id); v.boxes += b.boxes }
    m.set(k, v)
  }
  return [...m.values()].map(({ ids: _ids, ...v }) => ({ ...v, gp: v.sell - v.buy, gpPerBox: v.boxes ? Math.round(((v.sell - v.buy) / v.boxes) * 100) / 100 : null, buyPerBox: v.boxes ? Math.round((v.buy / v.boxes) * 100) / 100 : null }))
    .sort((a, b) => b.gp - a.gp || a.key.localeCompare(b.key))
}

/** Days to pay: invoice date → paid, per invoice that is paid. */
export function daysToPay(inv: { invoiceDate: string | null; paidAt: string | null }[]): { paid: number; avg: number | null; worst: number | null } {
  const d = inv.filter((i) => i.invoiceDate && i.paidAt).map((i) => Math.max(0, dayN(i.paidAt!) - dayN(i.invoiceDate!)))
  return { paid: d.length, avg: avg(d), worst: d.length ? Math.max(...d) : null }
}

export const BUSINESS_TYPES: { key: NonNullable<SBooking['businessType']>; label: string }[] = [
  { key: 'free_hand', label: 'Free hand' },
  { key: 'nominated_agent', label: 'Nominated by an agent' },
  { key: 'nominated_hq', label: "Nominated by the customer's head office" },
]
export const businessLabel = (k: string | null | undefined) => BUSINESS_TYPES.find((b) => b.key === k)?.label ?? 'Not set'
export const ENQUIRY_SOURCES: { key: string; label: string }[] = [
  { key: 'mail', label: 'Mail' }, { key: 'portal', label: 'Portal' }, { key: 'phone', label: 'Phone' },
  { key: 'agent', label: 'Agent' }, { key: 'referral', label: 'Referral' }, { key: 'walk_in', label: 'Walk-in' },
]
export const sourceLabel = (k: string | null | undefined) => ENQUIRY_SOURCES.find((s) => s.key === k)?.label ?? 'Not set'
