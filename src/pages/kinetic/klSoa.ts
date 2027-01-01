import { amt, dmy, type FileSheet } from '../../lib/rksSoa.ts'

/**
 * The Kinetic agent SOA for one agent and month (SQL 3541). Every figure is worked out in the database (kl_settlement_sheet); this file groups the lines
 * per booking for the summary sheet and lays out the two sheets for the screen, Excel and PDF. Pure, so the tests can load it.
 * The agent's copy (soaFiles) holds what the agent collected and how it is shared, never a buy, a slot cost or a profit. Our copy (ourSoaFiles) adds a sheet
 * with the slot cost and margin of each booking: it is a file of its own, for Admins.
 */
export type SoaStatus = 'draft' | 'sent' | 'finalised' | 'settled'
export interface KlSoaLine {
  id: string; booking_id: string | null; kind: 'commission' | 'freight_collect' | 'local_charge' | 'handling' | 'dnd_share' | 'manual'; side: 'Export' | 'Import'; charge: string | null; what: string
  collected: number | null; ours: number | null; agent_share: number | null; port_share: number | null; agent_due: number | null
  src_currency: string | null; src_amount: number | null; needs_rate: string | null; red: boolean; removed: boolean; edited: boolean; /** the debit note this line is (SQL 4043) */ note_id?: string | null
  says: 'pending' | 'agreed' | 'disputed'; dispute: string | null; dispute_at: string | null; reply: string | null; replied_at: string | null
}
export interface KlSoaBooking { id: string; ref: string; date: string; side: 'Export' | 'Import'; pol: string | null; pod: string | null; terms: 'Collect' | 'Prepaid' | null; n20: number; n40: number; etd: string | null; eta: string | null; bl: string | null; closed_later: boolean }
export interface KlSoaBalance {
  net: number; brought: { id: string; ref: string; month: string; amount: number }[]; brought_total: number; paid: number; own_open: number; left: number
  payments: { group: string; /** the part that settles this month and the ones before */ amount: number; /** the whole payment */ total: number; on: string; ref: string | null; by: string | null; typed_on: string; settles: { month: string; ref: string; amount: number }[] }[]
}
export interface KlSoaSheet {
  id: string; ref: string; month: string; currency: string; status: SoaStatus; fx: Record<string, number>; sent_at: string | null; finalised_at: string | null; settled_at: string | null
  agent: { id: string; name: string; country: string | null; address: string | null }
  bookings: KlSoaBooking[]; lines: KlSoaLine[]; balance: KlSoaBalance
  agreements: { ref: string; port: string; from: string; to: string | null }[]
  no_agent: { id: string; ref: string; date: string; side: string; end: 'POL' | 'POD'; port: string }[]
  /** who took it back from the agent last, and why (SQL 4078) */ taken_back?: { at: string; by: string | null; reason: string } | null
  /** bookings that belong here now but stand on another statement already */ elsewhere: { id: string; ref: string; on: string; on_id: string }[]
}
export const STATUS_WORD: Record<SoaStatus, string> = { draft: 'Draft', sent: 'Sent to agent', finalised: 'Finalised', settled: 'Settled' }
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
const v0 = (v: number | null | undefined) => Number(v ?? 0)

export interface KlSoaSums { freight: number; locals: number; collected: number; ours: number; agentShare: number; portShare: number; agentDue: number; net: number }
export function sums(lines: KlSoaLine[]): KlSoaSums {
  const t = { freight: 0, locals: 0, collected: 0, ours: 0, agentShare: 0, portShare: 0, agentDue: 0, net: 0 }
  for (const l of lines) {
    if (l.removed) continue
    if (l.kind === 'freight_collect') t.freight += v0(l.collected); else t.locals += v0(l.collected)
    t.collected += v0(l.collected); t.ours += v0(l.ours); t.agentShare += v0(l.agent_share); t.portShare += v0(l.port_share); t.agentDue += v0(l.agent_due)
  }
  t.net = t.ours - t.agentDue
  for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] = r2(t[k])
  return t
}

export interface KlSoaRow extends KlSoaSums { key: string; booking: KlSoaBooking | null; lines: KlSoaLine[]; red: number }
/** One row per booking in order of booking date, then one row for the lines without a booking. */
export function rowsOf(s: Pick<KlSoaSheet, 'bookings' | 'lines'>): KlSoaRow[] {
  const by = new Map<string, KlSoaLine[]>()
  for (const l of s.lines) by.set(l.booking_id ?? '', [...(by.get(l.booking_id ?? '') ?? []), l])
  const row = (key: string, booking: KlSoaBooking | null, lines: KlSoaLine[]): KlSoaRow => ({ key, booking, lines, red: lines.filter((l) => l.red && !l.removed).length, ...sums(lines) })
  return [...s.bookings.filter((b) => by.has(b.id)).map((b) => row(b.id, b, by.get(b.id)!)), ...(by.has('') ? [row('none', null, by.get('')!)] : [])]
}
export const boxText = (b: Pick<KlSoaBooking, 'n20' | 'n40'> | null) => (b ? [b.n20 ? `${b.n20}X20` : '', b.n40 ? `${b.n40}X40` : ''].filter(Boolean).join(' + ') : '')
export const monthName = (m: string) => { const [y, mo] = m.split('-').map(Number); return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][mo - 1]} ${y}` }
/** Who owes whom, in words. */
export const owes = (v: number, agent: string) => (v > 0 ? `${agent} owes us` : v < 0 ? `We owe ${agent}` : 'Nothing to settle')
/** The currencies whose rate still has to be typed. */
export const missingRates = (lines: KlSoaLine[]) => [...new Set(lines.filter((l) => !l.removed && l.needs_rate).map((l) => l.needs_rate!))].sort()

export function soaFiles(s: KlSoaSheet): FileSheet[] {
  const rows = rowsOf(s), t = sums(s.lines), b = s.balance
  return [
    { name: 'Summary', cols: [
      { label: 'Booking date', w: 11 }, { label: 'Booking no.', w: 18 }, { label: 'BL no.', w: 18 }, { label: 'Job', w: 9 }, { label: 'POL', w: 15 }, { label: 'POD', w: 15 }, { label: 'Containers', w: 13 }, { label: 'Freight', w: 10 },
      { label: 'Freight collected', num: true, w: 13 }, { label: 'Locals collected', num: true, w: 13 }, { label: 'Agent share', num: true, w: 12 }, { label: 'Port share', num: true, w: 12 }, { label: 'Our share', num: true, w: 12 }, { label: 'Due to agent', num: true, w: 12 }, { label: 'Net', num: true, w: 12 }],
    rows: rows.map((r) => [dmy(r.booking?.date), r.booking?.ref ?? 'Other lines', r.booking?.bl ?? '', r.booking?.side ?? '', r.booking?.pol ?? '', r.booking?.pod ?? '', boxText(r.booking), r.booking?.terms ?? '', r.freight, r.locals, r.agentShare, r.portShare, r.ours, r.agentDue, r.net]),
    total: [`${s.bookings.length} booking${s.bookings.length === 1 ? '' : 's'}`, '', '', '', '', '', '', '', t.freight, t.locals, t.agentShare, t.portShare, t.ours, t.agentDue, t.net],
    foot: [['Net for the month', t.net], ...b.brought.map((x): [string, number] => [`Brought forward from ${monthName(x.month)}`, Number(x.amount)]), ...(b.paid ? [[b.paid > 0 ? 'Paid by the agent' : 'Paid to the agent', -b.paid] as [string, number]] : []),
      [b.left > 0 ? `Balance due to us (${s.currency})` : b.left < 0 ? `Balance due to you (${s.currency})` : `Balance (${s.currency})`, Math.abs(b.left)]] },
    { name: 'Detailed', cols: [
      { label: 'Booking no.', w: 18 }, { label: 'Job', w: 9 }, { label: 'For', w: 46 }, { label: 'Agent collected', num: true, w: 13 }, { label: 'Agent share', num: true, w: 12 }, { label: 'Port share', num: true, w: 12 }, { label: 'Our share', num: true, w: 12 }, { label: 'Due to agent', num: true, w: 12 }],
    rows: rows.flatMap((r) => r.lines.filter((l) => !l.removed).map((l) => [r.booking?.ref ?? '', l.side, l.what, l.collected, l.agent_share, l.port_share, l.ours, l.agent_due])),
    total: ['Total', '', '', t.collected, t.agentShare, t.portShare, t.ours, t.agentDue] },
  ]
}
/** One booking of our copy, in rupees without GST (SQL 3652). margin is null while something is missing. */
export interface OurRow { booking_id: string; sales: number | null; slot: number | null; other_costs: number | null; margin: number | null; missing: string[] }
export function ourSoaFiles(s: KlSoaSheet, ours: OurRow[]): FileSheet[] {
  const by = new Map(ours.map((o) => [o.booking_id, o])), n = (v: number | null | undefined) => (v == null ? null : Number(v))
  const rows = rowsOf(s).filter((r) => r.booking).map((r) => ({ b: r.booking!, o: by.get(r.booking!.id) }))
  const sum = (k: 'sales' | 'slot' | 'other_costs' | 'margin') => r2(rows.reduce((a, r) => a + v0(r.o?.[k]), 0))
  return [{ name: 'Slot cost and margin', cols: [
      { label: 'Booking date', w: 11 }, { label: 'Booking no.', w: 18 }, { label: 'Job', w: 9 }, { label: 'POL', w: 15 }, { label: 'POD', w: 15 }, { label: 'Containers', w: 13 },
      { label: 'Sales (INR)', num: true, w: 14 }, { label: 'Slot cost (INR)', num: true, w: 14 }, { label: 'Other costs (INR)', num: true, w: 14 }, { label: 'Margin (INR)', num: true, w: 14 }, { label: 'Not entered yet', w: 34 }],
    rows: rows.map(({ b, o }) => [dmy(b.date), b.ref, b.side, b.pol ?? '', b.pod ?? '', boxText(b), n(o?.sales), n(o?.slot), n(o?.other_costs), n(o?.margin), (o?.missing ?? []).join(', ')]),
    total: ['Total', '', '', '', '', '', sum('sales'), sum('slot'), sum('other_costs'), sum('margin'), rows.some((r) => r.o && r.o.margin == null) ? 'Bookings with something missing have no margin' : ''] }, ...soaFiles(s)]
}
export { amt, dmy }
