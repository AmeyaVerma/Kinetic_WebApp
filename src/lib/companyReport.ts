/**
 * Company report for the MD (Siddharth, 23 Dec: "a page for him that he can use to know what is going on in the company, through the system
 * itself"). Pure rules over what md_company_report() returns, so the page, his Home and the tests give the same numbers.
 *
 *  Pipeline  booked, not sailed yet.
 *  Ongoing   sailed, not arrived.
 *  Arrived   reached the POD, not closed yet.
 *  Closed    his rule: DO released, every empty returned and every invoice paid. (Or closed in the ERP. Exports: BL released and paid.)
 *
 * Sailed and arrived come from what the team entered. Where nothing is entered but the ETD or ETA has passed, the booking moves on as well and
 * is marked, so a missed entry shows as "not entered" and never as a wrong stage without a warning.
 */
import { portShown } from './portDisplay'
type D = string | null
export interface CrBox { /** Kinetic: the box is back though no return date was entered (bookings brought over from the old ERP) */ back?: boolean; s: D; dis: D; out: D; cin: D; fin: D; fout: D; drop: D; sail: D }
export interface CrBooking {
  /** a Kinetic NVOCC booking (SQL 3581) */ nv?: boolean; /** its stage by the one stage rule (_kl_stages, 0 Booked to 7 Empty back; SQL 3739). Not sent for freight */ st?: number | null
  id: string; ref: string; type: 'Import' | 'Export'; customer: D; shipper: D; consignee: D; line: D; line_no: D; pol: D; pod: D; fpod: D; inland: boolean; cfs: D; cha: D; vessel: D; hbl: D; mbl: D
  etd: D; eta: D; fpod_eta: D; n: number; size: D; hold: boolean; closed: boolean; closed_on: D; created: string; do_valid: D; actual: D; t: Record<string, string>; boxes: CrBox[]
  /** freight terms on the MBL and HBL, and the rates per container type (ocean freight only; buy, rebate and payable to line serve the agent's SOA) */
  mbl_t?: D; hbl_t?: D; rates?: { t: D; cur: D; buy: number | null; sell: number | null; line: number | null }[]
}
export interface CrInvoice {
  id: string; ff: D; no: string; kind: string; party: D; date: D; due: D; cur: string; total: number; inr: number | null; got: number; /** what is left on it, credit notes taken off (RKS, SQL 3351) */ open?: number | null; got_on: D; paid: boolean; status: D
  /** Kinetic: brought over from the old ERP as a draft. A sale of its month, and counted as paid (owner, 26 Dec) */ old?: boolean
  zoho: boolean; zbal: number | null; zst: D; bank: boolean; buys: number
  /** without GST, in INR; its ocean freight part without and with GST */ net?: number | null; fr?: number; frg?: number
}
export interface CrZoho { id: string; no: string; ref: D; party: D; date: D; due: D; cur: string; bal: number; inr: number; ff?: D }
export interface CrBuy { id: string; ff: D; kind: string; vendor: D; no: D; file: D; at: string; sales: number; bill: D; paid: boolean; /** the Zoho bill with this invoice's number, linked or not */ zb: CrBill | null; /** what the uploaded invoice itself says (SQL 3050), used until its Zoho bill is in */ rd?: CrBill | null }
export interface CrBill { id: string; ff?: D; no: string; status: string; inr: number; bal?: number; net?: number | null; txt?: D; date?: D; due?: D }
/** 3360: what customers owe (_rks_owed) and the profit per booking (_rks_profit), worked out in the database for every screen. */
export type OwedPart = 'tax' | 'proforma' | 'zoho' | 'group'
export interface CrOwed { id: string; where: 'erp' | 'zoho'; part: OwedPart; no: string; kind: string; party: D; date: D; due: D; inr: number; ff: D }
export interface CrProfit { /** NVOCC (SQL 3641) */ nv?: boolean; ff: string; terms: 'Collect' | 'Prepaid' | null; sales: number; cost: number; margin: number | null; profit: number; missing: string[]; line_fr: number; should: number | null }
/** What an open NVOCC booking still needs and still brings, as typed and without GST (SQL 3646). slot is null when it is not entered. */
export interface CrNvFunds { ff: string; day: D; terms: 'Collect' | 'Prepaid' | null; slot: number | null; other: number; coming: number; missing: string[] }
export interface CrData { /** which bookings `profit` covers, when not all of them; and the month's costs that belong to no booking (empty moves) */ profit_kinds?: ('ff' | 'nv')[]; profit_month?: { what: string; month: string; inr: number; open: boolean }[]; nv_funds?: CrNvFunds[] | null; owed?: CrOwed[] | null; profit?: CrProfit[] | null; bookings: CrBooking[]; invoices: CrInvoice[]; zinv: CrZoho[]; zbills: CrZoho[]; buys: CrBuy[]; /** Zoho bills already on a booking */ bkbills?: CrBill[]; /** INR per USD, latest */ fx?: number | null }

export type Stage = 'pipeline' | 'ongoing' | 'arrived' | 'closed'
export const STAGE_WORD: Record<Stage, string> = { pipeline: 'Pipeline', ongoing: 'Ongoing', arrived: 'Arrived', closed: 'Closed' }
export type BoxState = 'planned' | 'sea' | 'pod' | 'enroute' | 'fpod' | 'out' | 'back' | 'noentry'

export interface Ship extends CrBooking {
  stage: Stage; /** sailed or arrived by its date only: nothing entered yet */ byDate: boolean
  /** NVOCC: the planned day has passed and the real one is not entered, so the stage has not moved */ ask: 'sail' | 'arrive' | null
  arrivedOn: D; teu: number; pod_name: string; dest: string; destKind: 'icd' | 'mswc' | 'cfs' | 'port' | 'none' | 'pod'
  firm: boolean; bl: D; blOk: boolean; doIn: D; doOut: D; agentHold: boolean; states: BoxState[]
  invoices: Receivable[]; owed: number; invoiced: boolean; /** Kinetic NVOCC: every empty is back, only closing is left */ toClose: boolean
}
/** Every container is back at the depot: no BL and no DO holds anything up on this booking any more, whatever was not marked. */
export const emptiesBack = (s: Pick<Ship, 'toClose' | 'states'>): boolean => s.toClose || (s.states.length > 0 && s.states.every((x) => x === 'back'))
export interface Receivable { id: string; no: string; kind: string; party: string; date: D; due: D; inr: number; ff: D; ref: string; days: number; where: 'erp' | 'zoho'; part: OwedPart }
export interface Payable { id: string; no: string; party: string; date: D; due: D; inr: number | null; days: number; ff: D; ref: string; /** the booking is read from the bill number in an uploaded line invoice */ guess: boolean; /** an uploaded invoice whose bill is not in Zoho yet */ notInZoho?: boolean }

const num = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 86_400_000
export const daysBetween = (from: string, to: string) => Math.round(num(to) - num(from))
const isNS = (p: D) => /nhava|jawaharlal|jnpt|innsa/i.test(p ?? '')
const tidy = (p: D) => (isNS(p) ? 'Nhava Sheva' : (p ?? '').trim())
const caps = (p: string) => p.replace(/^icd\s+(.)(.*)$/i, (_, a: string, b: string) => `ICD ${a.toUpperCase()}${b.toLowerCase()}`)
const teuOf = (t: D) => (/(^|\D)(40|45)/.test(t ?? '') ? 2 : /(^|\D)20/.test(t ?? '') ? 1 : 0)
const isSister = (p: D) => /^(kinetic|rks|fedrex)\b/i.test((p ?? '').trim())
const key = (s: D) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const first = (p: D) => key((p ?? '').trim().split(/\s+/)[0])

export function buildReport(d: CrData, today: string) {
  const past = (x: D | undefined): x is string => !!x && x.slice(0, 10) <= today
  const refOf = new Map(d.bookings.map((b) => [b.id, b.ref]))
  const late = (due: D) => (due ? daysBetween(due, today) : 0)

  /* money in: what the ERP has unpaid, and Zoho invoices the ERP does not hold (the older ones) */
  const live = d.invoices.filter((i) => !i.old), old = d.invoices.filter((i) => i.old)
  const left = (i: CrInvoice) => {
    if (i.paid) return 0
    const total = Number(i.total) || 0, bal = Math.max(0, i.open != null ? Number(i.open) : total - Number(i.got))
    return bal <= 1 ? 0 : Math.round((Number(i.inr ?? total) || 0) * (total ? bal / total : 1))
  }
  const own = (o: CrOwed): Receivable => ({ id: o.id, no: o.no, kind: o.kind, party: o.party ?? '', date: o.date, due: o.due, inr: Number(o.inr), ff: o.ff, ref: refOf.get(o.ff ?? '') ?? '', days: late(o.due ?? o.date), where: o.where, part: o.part })
  const erpOpen: Receivable[] = d.owed ? d.owed.filter((o) => o.where === 'erp' && Number(o.inr) > 1).map(own) : live.filter((i) => left(i) > 0).map((i) => ({ id: i.id, no: i.no, kind: i.kind, party: i.party ?? '', date: i.date, due: i.due, inr: left(i), ff: i.ff, ref: refOf.get(i.ff ?? '') ?? '', days: late(i.due), where: 'erp', part: isSister(i.party) ? 'group' : i.kind === 'Proforma' ? 'proforma' : 'tax' }))
  // the same bill standing in both: the same number, or the same amount for the same customer
  const inErp = (z: CrZoho) => live.some((i) => key(i.no) === key(z.no) || (Math.round(Number(i.inr ?? i.total)) === Math.round(z.inr) && first(i.party) === first(z.party) && !!i.date && !!z.date && Math.abs(daysBetween(i.date, z.date)) <= 15))
  // Siddharth, 23 Dec: "show only rks data in rks": what Kinetic and Fedrex owe RKS, or RKS owes them, is left out of every figure
  const oldZoho: Receivable[] = d.owed ? d.owed.filter((o) => o.where === 'zoho').map(own) : d.zinv.filter((z) => !inErp(z) && z.inr >= 1).map((z): Receivable => ({ id: z.id, no: z.no, kind: 'Tax Invoice', party: z.party ?? '', date: z.date, due: z.due, inr: z.inr, ff: null, ref: '', days: late(z.due), where: 'zoho', part: isSister(z.party) ? 'group' : 'zoho' }))
  const allOwed = [...erpOpen, ...oldZoho], group = allOwed.filter((x) => x.part === 'group')
  const receivable = allOwed.filter((x) => x.part !== 'group').sort((a, b) => b.days - a.days || b.inr - a.inr)

  /* money out: open Zoho bills. An uploaded line invoice carries the bill number in its number or file name, which tells the booking. */
  const payable: Payable[] = d.zbills.filter((z) => z.inr >= 1 && !isSister(z.party)).map((z) => { const b = d.buys.find((x) => x.zb?.id === z.id), ff = z.ff ?? b?.ff ?? null; return { id: z.id, no: z.no, party: z.party ?? '', date: z.date, due: z.due, inr: z.inr, days: late(z.due), ff, ref: refOf.get(ff ?? '') ?? '', guess: !z.ff && !!b } })
  // uploaded line and vendor invoices with no bill in Zoho yet: to pay by the amount on the invoice itself; once the Zoho bill is in, only that one counts
  for (const b of d.buys) if (!b.zb && b.rd && (b.rd.bal ?? 0) >= 1 && !isSister(b.vendor)) payable.push({ id: b.id, no: b.rd.no, party: b.vendor ?? '', date: b.rd.date ?? b.at, due: b.rd.due ?? null, inr: b.rd.bal!, days: late(b.rd.due ?? null), ff: b.ff, ref: refOf.get(b.ff ?? '') ?? '', guess: false, notInZoho: !b.bill })
  // and those whose amount could not be read
  const linePending: Payable[] = d.buys.filter((b) => !b.paid && !b.zb && !b.rd).map((b) => ({ id: b.id, no: b.no || b.file || 'Line invoice', party: b.vendor ?? '', date: b.at, due: null, inr: null, days: 0, ff: b.ff, ref: refOf.get(b.ff ?? '') ?? '', guess: false }))
  payable.sort((a, b) => b.days - a.days || (b.inr ?? 0) - (a.inr ?? 0))

  const ships: Ship[] = d.bookings.map((b) => {
    const t = (c: string) => (past(b.t[c]) ? b.t[c] : null)
    const any = (k: Exclude<keyof CrBox, 'back'>) => b.boxes.map((x) => x[k]).filter((x): x is string => past(x)).sort()[0] ?? null
    const imp = b.type === 'Import'
    const own = d.invoices.filter((i) => i.ff === b.id), mine = erpOpen.filter((r) => r.ff === b.id)
    const seen = imp ? t('imp_discharged') ?? (past(b.actual) ? b.actual : null) ?? any('dis') ?? any('out') ?? t('imp_port_out') ?? t('imp_fpod_arrived') ?? any('fin') ?? any('cin') ?? any('drop') ?? t('imp_empty_drop') : t('exp_arrived_fpod')
    const went = t('imp_on_board') ?? t('exp_sailed') ?? any('sail')
    // an NVOCC booking stands where Home, its list and Everything have it: by what is entered, never by a planned date alone
    const st = b.nv && b.st != null ? b.st : null
    const allBackNv = !!b.nv && b.boxes.length > 0 && b.boxes.length >= b.n && b.boxes.every((x) => past(x.drop) || x.back)
    const arrived = st !== null ? st >= 5 : !!seen || past(b.eta) || allBackNv, sailed = st !== null ? st >= 3 : arrived || !!went || past(b.etd)
    const doOut = t('imp_do_release_cha')
    const allBack = b.boxes.length ? b.boxes.every((x) => past(x.drop) || x.back) && b.boxes.length >= b.n : !!t('imp_empty_drop')
    const paidAll = own.length > 0 && mine.length === 0
    const closed = b.closed || (st === null && arrived && paidAll && (imp ? !!doOut && allBack : !!(t('exp_cust_bl_released') ?? t('exp_bl_released'))))
    const stage: Stage = closed ? 'closed' : arrived ? 'arrived' : sailed ? 'ongoing' : 'pipeline'
    const junk = /other than/i.test(b.fpod ?? '')
    const pod = (b.nv && !isNS(b.pod) ? portShown(b.pod) : tidy(b.pod)) || 'POD not set', inland = b.inland && !junk && tidy(b.fpod) !== pod
    const destKind = !imp || (b.nv && !inland) ? 'pod' : inland ? (/icd|inland/i.test(b.fpod ?? '') ? 'icd' : 'port') : /mswc/i.test(b.cfs ?? '') ? 'mswc' : b.cfs ? 'cfs' : isNS(b.pod) ? 'none' : 'pod'
    const dest = destKind === 'icd' || destKind === 'port' ? caps(tidy(b.fpod)) : destKind === 'mswc' ? 'MSWC CFS' : destKind === 'cfs' ? b.cfs! : destKind === 'none' ? 'CFS or ICD not entered' : pod
    const boxes: CrBox[] = [...b.boxes, ...Array.from({ length: Math.max(0, b.n - b.boxes.length) }, () => ({ s: b.size, dis: null, out: null, cin: null, fin: null, fout: null, drop: null, sail: null }))]
    const states = !imp && !b.nv ? [] : boxes.map((x): BoxState => {
      if (past(x.drop) || x.back || (!b.boxes.length && t('imp_empty_drop'))) return 'back'
      if (inland && past(x.fin)) return 'fpod'
      if (past(x.out)) return inland ? 'enroute' : 'out'
      if (past(x.cin)) return 'out'
      if (past(x.dis) || seen) return 'pod'
      return arrived ? 'noentry' : sailed ? 'sea' : 'planned'
    })
    const bl = t(imp ? 'imp_obl_received' : 'exp_cust_bl_released') ?? (imp ? null : t('exp_bl_released')), doIn = t('imp_do_received')
    return {
      ...b, stage, ask: st === null || closed ? null : !sailed && past(b.etd) ? 'sail' : sailed && !arrived && past(b.eta) ? 'arrive' : null,
      byDate: st === null && !b.closed && (stage === 'arrived' ? !seen : stage === 'ongoing' ? !went : false), arrivedOn: seen ?? (arrived ? b.eta : null), teu: boxes.reduce((n, x) => n + (teuOf(x.s) || teuOf(b.size)), 0),
      pod_name: pod, dest, destKind, firm: b.nv ? !!b.vessel : !!b.line_no, bl, blOk: !!bl || !!doIn || !!doOut, doIn, doOut, agentHold: !!t('imp_agent_hold'), states,
      invoices: mine, owed: mine.reduce((n, r) => n + r.inr, 0), invoiced: own.length > 0, toClose: (st !== null ? st >= 7 : allBackNv) && !closed,
    }
  })
  const open = ships.filter((s) => s.stage !== 'closed')
  // Y19: a place like Hazira is a port, so the word ICD stands only while a booking really goes to one
  const destWord = open.some((s) => s.destKind === 'icd') ? 'CFS or ICD not entered' : 'CFS or onward place not entered'
  for (const s of ships) if (s.destKind === 'none') s.dest = destWord
  const kl = d.bookings.some((b) => b.nv)

  /* papers and links that are missing */
  const gaps = {
    // F169: judged by booking. A booking's freight, local and storage invoices are linked to different sales invoices, so one invoice alone says nothing
    buyNoSale: d.bookings.filter((b) => !live.some((i) => i.ff === b.id)).flatMap((b): Gap[] => {
      const l = d.buys.filter((x) => x.ff === b.id && !x.sales)
      return l.length ? [{ id: b.id, no: count(l.length, b.nv ? 'vendor invoice' : 'line invoice'), party: b.customer ?? '', ff: b.id, ref: b.ref, inr: l.every((x) => x.zb ?? x.rd) ? l.reduce((a, x) => a + (x.zb ?? x.rd)!.inr, 0) : null, note: 'Nothing billed to the customer' }] : []
    }).concat(d.buys.filter((b) => !b.ff && !b.sales).map((b) => ({ id: b.id, no: b.no || b.file || '', party: b.vendor ?? '', ff: null, ref: '', inr: (b.zb ?? b.rd)?.inr ?? null, note: 'No booking and no sales invoice' }))),
    // a proforma is not counted here: the line's invoice may still be on its way while the customer has not paid
    saleNoBuy: d.bookings.flatMap((b): Gap[] => {
      const l = live.filter((i) => i.ff === b.id && i.kind === 'Tax Invoice')
      return l.length && !d.buys.some((x) => x.ff === b.id) && !(d.bkbills ?? []).some((x) => x.ff === b.id) ? [{ id: b.id, no: count(l.length, 'tax invoice'), party: b.customer ?? '', ff: b.id, ref: b.ref, inr: l.reduce((a, i) => a + Number(i.inr ?? i.total), 0), note: b.nv ? 'No slot, terminal, port or haulage invoice uploaded' : 'No line invoice uploaded' }] : []
    }),
    noZoho: [
      ...live.filter((i) => i.kind !== 'Proforma' && !i.zoho && !d.zinv.some((z) => key(z.no) === key(i.no))).map((i) => ({ id: i.id, no: i.no, party: i.party ?? '', ff: i.ff, ref: refOf.get(i.ff ?? '') ?? '', inr: Number(i.inr ?? i.total), note: 'Sales: not in Zoho' })),
      ...live.filter((i) => i.kind !== 'Proforma' && i.paid && (i.zbal ?? 0) > 1).map((i) => ({ id: `${i.id}p`, no: i.no, party: i.party ?? '', ff: i.ff, ref: refOf.get(i.ff ?? '') ?? '', inr: Math.round(i.zbal!), note: 'Sales: paid in the ERP, still open in Zoho' })),
      ...d.buys.filter((b) => !b.bill && !b.paid).map((b) => ({ id: b.id, no: b.no || b.file || '', party: b.vendor ?? '', ff: b.ff, ref: refOf.get(b.ff ?? '') ?? '', inr: (b.zb ?? b.rd)?.inr ?? null, note: b.zb ? `Purchase: Zoho bill is there (${b.zb.status}), not linked` : 'Purchase: no Zoho bill or payment' })),
    ],
  }

  /* due in 5 days or already late */
  const near = (x: D) => !!x && daysBetween(today, x) <= URGENT_DAYS
  const work = open.filter((s) => !s.hold && !s.toClose), item = (s: Ship, on: D, note: string) => ({ id: s.id, ref: s.ref, party: s.customer ?? '', days: on ? daysBetween(today, on) : 0, note })
  const urgent: Urgent[] = [
    { key: 'pay', title: 'Customer payment pending', tab: 'money' as const, rows: work.filter((s) => s.type === 'Import' && s.owed > 0 && near(s.eta)).map((s) => item(s, s.eta, inrShort(s.owed))) },
    { key: 'uninv', title: 'No invoice made', tab: 'money' as const, rows: work.filter((s) => (s.type === 'Import' || s.nv) && !s.invoiced && near(s.eta)).map((s) => item(s, s.eta, 'Not invoiced')) },
    { key: 'bl', title: 'Release BL not received', tab: 'bldo' as const, rows: work.filter((s) => s.type === 'Import' && !s.blOk && near(s.eta)).map((s) => item(s, s.eta, s.agentHold ? 'On hold by agent' : 'Release BL to come')) },
    { key: 'dov', title: 'DO validity ending', tab: 'bldo' as const, rows: work.filter((s) => s.do_valid && near(s.do_valid) && s.states.some((x) => x === 'pod' || x === 'noentry')).map((s) => item(s, s.do_valid, 'Containers still at port')) },
    { key: 'line', title: "Sailing without the line's booking no.", tab: 'ships' as const, rows: work.filter((s) => !s.firm && !s.nv && s.stage === 'pipeline' && near(s.etd)).map((s) => item(s, s.etd, s.line ?? 'Line not set')) },
    { key: 'dest', title: destWord, tab: 'ships' as const, rows: work.filter((s) => s.destKind === 'none' && near(s.eta) && !s.doOut).map((s) => item(s, s.eta, 'Nhava Sheva')) },
    { key: 'bills', title: kl ? 'Line, slot and vendor bills to pay' : 'Line and vendor bills to pay', tab: 'money' as const, rows: payable.filter((p) => near(p.due)).map((p) => ({ id: p.id, ref: p.no, party: p.party, days: -p.days, note: inrShort(p.inr ?? 0) })) },
  ].filter((u) => u.rows.length).map((u) => {
    const rows = u.rows.sort((a, b) => a.days - b.days), over = rows.filter((x) => x.days < 0).length, word = u.key === 'bills' ? 'late' : u.key === 'line' ? 'past ETD' : u.key === 'dov' ? 'expired' : 'already arrived'
    const sum = u.key === 'bills' ? sumInr(payable.filter((p) => near(p.due))) : u.key === 'pay' ? work.filter((s) => rows.some((x) => x.id === s.id)).reduce((a, s) => a + s.owed, 0) : 0
    return { ...u, rows, sub: [sum ? inrShort(sum) : '', over ? `${over} ${word}` : '', rows.length - over ? `${rows.length - over} in the next 5 days` : ''].filter(Boolean).join(', ') }
  })

  /** no bill of any kind is in the ERP: what lines cost is not known, which is not the same as nothing */
  const noBills = !d.zbills.length && !(d.bkbills ?? []).length && !d.buys.length
  return { today, data: d, noBills, /** Kinetic: NVOCC bookings are in here */ kl, old, ships, open, receivable, group, payable, linePending, gaps, urgent, invoices: live }
}
interface Gap { id: string; no: string; party: string; ff: D; ref: string; inr: number | null; note: string }
const count = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
/** What customers owe by its parts, in the order every screen shows them. */
export const OWED_WORD: Record<OwedPart, string> = { tax: 'Tax invoices', proforma: 'Proformas', zoho: 'Older invoices, in Zoho only', group: 'Kinetic and Fedrex, not counted' }
export const URGENT_DAYS = 5
export interface Urgent { key: string; title: string; sub: string; tab: 'money' | 'bldo' | 'ships'; rows: { id: string; ref: string; party: string; days: number; note: string }[] }
export type Report = ReturnType<typeof buildReport>

export const boxesOf = (l: { n: number }[]) => l.reduce((a, s) => a + s.n, 0)
/** Containers under one column of a stage table. The table has no Closed column: a closed booking has arrived. */
export const boxesAt = (l: Ship[], st: Stage) => boxesOf(l.filter((s) => (s.stage === 'closed' ? 'arrived' : s.stage) === st))
/** "14 bills open in Zoho", or how many of them are not there yet. Without a Zoho connection Zoho is not named. */
export function billsWord(l: Payable[], noZoho = false): string {
  const out = l.filter((p) => p.notInZoho).length, n = `${count(l.length, 'bill')} open`
  return noZoho || !l.length ? n : out === l.length ? `${n}, not in Zoho yet` : out ? `${n}, ${out} of them not in Zoho yet` : `${n} in Zoho`
}
export const sumInr = (l: { inr: number | null }[]) => l.reduce((a, r) => a + (r.inr ?? 0), 0)
/** ₹1.31 Cr, ₹43.7 L, ₹7,080 */
export function inrShort(v: number): string {
  const a = Math.abs(v), s = v < 0 ? '-' : ''
  return a >= 1e7 ? `${s}₹${(a / 1e7).toFixed(2)} Cr` : a >= 1e5 ? `${s}₹${(a / 1e5).toFixed(1)} L` : `${s}₹${Math.round(a).toLocaleString('en-IN')}`
}

/** Imports by port, then by where the containers go from there: bookings and containers, by stage. */
export interface Route { pod: string; dest: string; kind: Ship['destKind']; ships: Ship[] }
export function routesOf(ships: Ship[]): { pod: string; routes: Route[] }[] {
  const by = new Map<string, Route>(), order = ['mswc', 'cfs', 'icd', 'port', 'none', 'pod']
  for (const s of ships) if (s.type === 'Import' || s.nv) { const k = `${s.pod_name}|${s.dest}`; const r = by.get(k) ?? { pod: s.pod_name, dest: s.dest, kind: s.destKind, ships: [] }; r.ships.push(s); by.set(k, r) }
  const pods = [...new Set([...by.values()].map((r) => r.pod))].sort((a, b) => Number(b === 'Nhava Sheva') - Number(a === 'Nhava Sheva') || Number(b === 'Mundra') - Number(a === 'Mundra') || a.localeCompare(b))
  return pods.map((pod) => ({ pod, routes: [...by.values()].filter((r) => r.pod === pod).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || boxesOf(b.ships) - boxesOf(a.ships)) }))
}

/** The day a booking counts by in a month: its arrival, else its ETA. A closed NVOCC booking may never have had an arrival entered. */
export const dayIn = (s: Ship): D => (s.stage === 'arrived' || s.stage === 'closed' ? s.arrivedOn : null) ?? s.eta

/** One month: containers due in (by ETA at POD), arrived, still to come, and the money around them. */
export function monthOf(r: Report, ym: string) {
  const inM = (x: D) => !!x && x.slice(0, 7) === ym
  const imps = r.ships.filter((s) => (s.type === 'Import' || s.nv) && inM(dayIn(s)))
  const here = imps.filter((s) => s.stage === 'arrived' || s.stage === 'closed'), toCome = imps.filter((s) => !here.includes(s))
  const weeks = [[1, 7], [8, 14], [15, 21], [22, 31]].map(([a, b]) => {
    const l = imps.filter((s) => { const dd = Number((dayIn(s) ?? '').slice(8, 10)); return dd >= a && dd <= b })
    return { label: `${a} to ${Math.min(b, new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate())}`, all: boxesOf(l), here: boxesOf(l.filter((s) => here.includes(s))) }
  })
  const bills = r.payable.filter((p) => inM(p.due))
  return {
    imps, here, toCome, weeks, owed: imps.reduce((a, s) => a + s.owed, 0), owedShips: imps.filter((s) => s.owed > 0), notInvoiced: imps.filter((s) => !s.invoiced && s.stage !== 'closed'), bills,
    received: r.invoices.filter((i) => inM(i.got_on)).reduce((a, i) => a + (i.total ? (Number(i.got) / Number(i.total)) * Number(i.inr ?? i.total) : 0), 0),
    billedOut: [...r.invoices, ...r.old].filter((i) => i.kind === 'Tax Invoice' && inM(i.date)), created: r.ships.filter((s) => inM(s.created)),
    sailed: r.ships.filter((s) => s.stage !== 'pipeline' && inM(s.etd)), doOut: r.ships.filter((s) => inM(s.doOut)),
    emptiesBack: r.ships.reduce((a, s) => a + s.boxes.filter((b) => inM(b.drop)).length, 0), closed: r.ships.filter((s) => s.stage === 'closed' && inM(s.closed_on)),
  }
}
