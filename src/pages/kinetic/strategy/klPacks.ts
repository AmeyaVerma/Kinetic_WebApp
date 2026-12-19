import type { SheetSpec } from '../../../lib/dsrDownload'
import { lossLabel } from '../../../lib/enquiries'
import {
  agentCard, avg, bookingDay, customerKey, customerRhythm, daysToPay, fleetByPortBoard, freeDaysUsed, freeUseSummary, funnel, givenPerMonth,
  gpBy, inPeriod, laneKey, lanes, lastMonths, monthOf, pct, priorPeriod, shareOfWallet, speed, strategyAlerts, tradeImbalance,
  transitDays, volume, type Period, type SBooking,
} from './klStrategy'
import type { StrategyLoad } from './klStrategyData'

/**
 * The two packs (19 Dec, Claude's pick): the monthly meeting pack (Admin only: everything for the month on one sheet, as Excel or
 * PDF) and the customer review pack (for one customer, no margins, nothing about other customers). Both are made when someone
 * presses the button; nothing is sent to anyone.
 */
// section column names go out as bold 'total' rows: the sheet's own 'head' kind always prints the fixed column labels
type Row = { kind: 'band' | 'total' | 'row'; cells: string[] }
const W = 6
const pad = (c: (string | number | null | undefined)[]) => [...c.map((x) => (x == null ? '' : String(x))), ...Array(W).fill('')].slice(0, W)
const band = (t: string): Row => ({ kind: 'band', cells: pad([t]) })
const head = (...c: string[]): Row => ({ kind: 'total', cells: pad(c) })
const row = (...c: (string | number | null | undefined)[]): Row => ({ kind: 'row', cells: pad(c) })
const signed = (n: number) => (n > 0 ? `+${n}` : String(n))
const d = (v: number | null | undefined, unit = '') => (v == null ? '—' : `${v}${unit}`)
const monthEnd = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
export const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

function toSpec(title: string, heading: string[], rows: Row[], brand: Pick<SheetSpec, 'company' | 'footer' | 'logoUrl'>): SheetSpec {
  return {
    title, ...brand, heading, noGroups: true, repeatHead: true, theme: { head: '1F3A5F', band: '1F3A5F' },
    cols: Array.from({ length: W }, (_, i) => ({ label: String.fromCharCode(65 + i), group: '' })),
    rows: rows.map((r) => r.cells), rowKinds: rows.map((r) => r.kind),
  }
}

export function meetingPack(data: StrategyLoad, month: string, today: string, brand: Pick<SheetSpec, 'company' | 'footer' | 'logoUrl'>): SheetSpec {
  const p: Period = { from: `${month}-01`, to: monthEnd(month) }
  const before = priorPeriod(p)
  const all = data.bookings
  const now = all.filter((b) => inPeriod(bookingDay(b), p)), prev = all.filter((b) => inPeriod(bookingDay(b), before))
  const v = volume(now), vb = volume(prev)
  const agentName = new Map(data.agents.map((a) => [a.id, a.name]))
  const rows: Row[] = []

  rows.push(band(`Summary, ${monthName(month)}`), head('Number', 'This month', 'Month before', 'Change'))
  rows.push(row('Bookings', v.bookings, vb.bookings, signed(v.bookings - vb.bookings)), row('Boxes', v.boxes, vb.boxes, signed(v.boxes - vb.boxes)), row('TEU', v.teu, vb.teu, signed(Math.round((v.teu - vb.teu) * 10) / 10)))
  rows.push(row('Cross trade share', d(pct(now.filter((b) => b.crossTrade).length, now.length), '%'), d(pct(prev.filter((b) => b.crossTrade).length, prev.length), '%')))
  const custNow = new Set(now.map(customerKey)), firstSeen = new Map<string, string>()
  for (const b of all) { const k = customerKey(b); const day = bookingDay(b); if (day && (!firstSeen.has(k) || day < firstSeen.get(k)!)) firstSeen.set(k, day) }
  rows.push(row('Customers who booked', custNow.size), row('New customers', [...custNow].filter((k) => inPeriod(firstSeen.get(k) ?? '', p)).length))

  const enq = data.enquiries.filter((e) => inPeriod(e.date, p))
  const f = funnel(enq, now.length)
  rows.push(band('Enquiries to bookings'), head('Enquiries', 'Open', 'Won', 'Lost', 'Win rate', 'Price gap on rate losses'))
  rows.push(row(f.enquiries, f.open, f.won, f.lost, d(f.winRate, '%'), f.priceGap == null ? '—' : `${f.priceGap}% above what they wanted`))
  if (f.reasons.length) { rows.push(head('Why we lost', 'Enquiries')); for (const r of f.reasons) rows.push(row(lossLabel(r.reason) || r.reason, r.n)) }

  rows.push(band('Top 10 customers'), head('Customer', 'Boxes this month', 'Boxes a month (12 months)', 'Share of wallet', 'Days since last booking', 'Usual gap (days)'))
  const rhythm = customerRhythm(all, today)
  const top = [...new Map(now.map((b) => [customerKey(b), 0])).keys()].map((k) => ({ k, n: now.filter((b) => customerKey(b) === k).reduce((s, b) => s + b.boxes, 0) })).sort((a, b) => b.n - a.n).slice(0, 10)
  for (const t of top) {
    const r = rhythm.find((x) => x.key === t.k)
    const given = givenPerMonth(all.filter((b) => customerKey(b) === t.k), today)
    const cap = r?.partyId ? data.capacity.get(r.partyId) : null
    rows.push(row(r?.name ?? 'Not named', t.n, d(given), d(shareOfWallet(given, cap), '%'), r?.sinceLast, d(r?.usualGap)))
  }
  if (!top.length) rows.push(row('No bookings this month'))

  rows.push(band('Lanes'), head('Lane', 'Boxes this month', 'Month before', 'Transit days', 'Balance at POL', 'Balance at POD'))
  for (const l of lanes(all, data.enquiries, lastMonths(month + '-15', 2)).filter((x) => x.lastMonth || x.monthBefore).slice(0, 12)) rows.push(row(l.lane, l.lastMonth, l.monthBefore, d(l.transitAvg), signed(l.polBalance), signed(l.podBalance)))

  rows.push(band('Agents'), head('Agent', 'Canvassed (export / import)', 'Handled as origin / POD', 'Carrier confirmation (h)', 'Reporting lag (days)', 'Box turn at their ports (days)'))
  const used = [...new Set(now.flatMap((b) => [b.canvassAgentId, b.originAgentId, b.podAgentId]).filter((x): x is string => !!x))]
  for (const id of used) {
    const a = data.agents.find((x) => x.id === id)
    const c = agentCard(id, now, data.marks, data.turns, a?.ports ?? [])
    rows.push(row(agentName.get(id) ?? 'Agent', `${c.canvassedExport} / ${c.canvassedImport}`, `${c.originBookings} / ${c.podBookings}`, d(c.confirmLag), d(c.reportLagAvg), d(c.turnAvg)))
  }
  if (!used.length) rows.push(row('No agents on this month’s bookings yet'))

  const sp = speed(now)
  rows.push(band('Service speed'), head('Number', 'This month'))
  rows.push(row('Carrier confirmation, median hours', d(sp.confirmLag)), row('Booking copy to customer, median hours', d(sp.copyTurn)), row('Transit, average days', d(avg(now.map(transitDays).filter((x): x is number => x != null)))))

  rows.push(band('Fleet today'), head('Port', 'Boxes', `Idle ${data.idleLimit.days}+ days`, 'Turn days', 'Balance', 'No move 30+ days'))
  for (const r of fleetByPortBoard(data.boxes, data.idleNow, data.turns, tradeImbalance(all), today, data.idleLimit.days)) rows.push(row(r.port, r.total, r.idleLong, d(r.turnAvg), signed(r.balance), r.noMove30))

  const ids = new Set(now.map((b) => b.id))
  const billed = data.dndBilled.filter((x) => ids.has(x.bookingId))
  const byCur = new Map<string, { billed: number; collected: number }>()
  for (const x of billed) { const v0 = byCur.get(x.currency) ?? { billed: 0, collected: 0 }; v0.billed += x.amount; if (/paid|collected/i.test(x.status)) v0.collected += x.amount; byCur.set(x.currency, v0) }
  const waived = [...ids].reduce((s, id) => s + (data.waivedDays.get(id) ?? 0), 0)
  rows.push(band('Detention'), head('Currency', 'Billed', 'Collected', 'Days waived', 'Boxes past free days today'))
  const running = data.dnd.filter((r) => r.over > 0 && !r.clockEnd).length
  if (byCur.size) for (const [c, x] of byCur) rows.push(row(c || '—', Math.round(x.billed), Math.round(x.collected), waived, running))
  else rows.push(row('No detention billed this month', '', '', waived, running))

  rows.push(band('M&R'), head('Jobs', 'Recovered from the customer'))
  rows.push(row(data.mnr.length, data.mnr.filter((m) => m.recovered).length))

  rows.push(band('Money (Admin only)'), head('Currency', 'Sell', 'Buy', 'GP', 'Boxes with rates', 'GP per box'))
  const gp = gpBy(now, data.charges, () => 'all')
  for (const g of gp) rows.push(row(g.currency, Math.round(g.sell), Math.round(g.buy), Math.round(g.gp), g.boxes, d(g.gpPerBox)))
  if (!gp.length) rows.push(row('No rates on this month’s bookings yet'))
  const pay = daysToPay(data.invoices.filter((i) => ids.has(i.bookingId)))
  rows.push(row('Days to pay', `average ${d(pay.avg)}`, `worst ${d(pay.worst)}`, `${pay.paid} invoices paid`))

  const alerts = strategyAlerts({ rhythm, rows: all, enq: data.enquiries, capacity: data.capacity, fleet: fleetByPortBoard(data.boxes, data.idleNow, data.turns, tradeImbalance(all), today, data.idleLimit.days), boxes: data.boxes, idleLimit: data.idleLimit, today, agentName: (id) => agentName.get(id) ?? 'Agent' })
  rows.push(band('Alerts'), head('What to look at'))
  for (const a of alerts) rows.push(row(a.text))
  if (!alerts.length) rows.push(row('Nothing to flag'))

  return toSpec(`Kinetic monthly meeting pack, ${monthName(month)}`, [`Month: ${monthName(month)}`, `Made ${today}. Admin only.`], rows, brand)
}

/** Customer review pack: what we moved for one customer in a period. No rates, margins or other customers' names. */
export function customerReviewPack(data: StrategyLoad, customer: { key: string; name: string }, p: Period, today: string, brand: Pick<SheetSpec, 'company' | 'footer' | 'logoUrl'>): SheetSpec {
  const mine = data.bookings.filter((b) => customerKey(b) === customer.key && inPeriod(bookingDay(b), p))
  const rows: Row[] = []
  const v = volume(mine)
  const use = freeUseSummary(freeDaysUsed(mine, data.marks))
  rows.push(band('What we moved for you'), head('Number', 'Value'))
  rows.push(row('Bookings', v.bookings), row('Boxes', v.boxes), row('TEU', v.teu))
  rows.push(row('Average transit, sailing to discharge (days)', d(avg(mine.map(transitDays).filter((x): x is number => x != null)))))
  rows.push(row('Free days used on average', use.boxes ? `${d(use.usedAvg)} of ${d(use.givenAvg)}` : '—'))
  rows.push(row('Boxes returned within free days', use.boxes ? `${d(use.onTimePct, '%')} of ${use.boxes}` : '—'))
  rows.push(band('By month'), head('Month', 'Bookings', 'Boxes'))
  const months = [...new Set(mine.map((b) => monthOf(bookingDay(b))).filter(Boolean))].sort()
  for (const m of months) { const x = mine.filter((b) => monthOf(bookingDay(b)) === m); rows.push(row(monthName(m), x.length, x.reduce((s, b) => s + b.boxes, 0))) }
  rows.push(band('By lane'), head('Lane', 'Bookings', 'Boxes', 'Average transit (days)'))
  const byLane = new Map<string, SBooking[]>()
  for (const b of mine) byLane.set(laneKey(b), [...(byLane.get(laneKey(b)) ?? []), b])
  for (const [l, x] of byLane) rows.push(row(l, x.length, x.reduce((s, b) => s + b.boxes, 0), d(avg(x.map(transitDays).filter((y): y is number => y != null)))))
  rows.push(band('Bookings'), head('Booking', 'Lane', 'Sailed', 'Arrived', 'Boxes'))
  for (const b of [...mine].sort((a, b) => bookingDay(a).localeCompare(bookingDay(b)))) rows.push(row(b.ref, laneKey(b), b.etd ?? '—', b.eta ?? '—', b.boxes))
  if (!mine.length) rows.push(row('No bookings in this period'))
  return toSpec(`Review for ${customer.name}`, [`${customer.name}`, `${p.from} to ${p.to}`, `Prepared ${today}`], rows, brand)
}
