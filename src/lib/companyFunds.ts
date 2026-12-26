import { daysBetween, type CrBill, type Report, type Ship } from './companyReport'

/**
 * Funds and profit for the MD (Siddharth, 24 Dec).
 *
 *  Kinetic's own containers (NVOCC): there is no line. Needed is slot cost, then terminal, port and haulage; coming is what is typed for the customer
 *  and not billed yet. Both come worked out from the database (SQL 3646), and so does the profit (SQL 3640).
 *
 * Buy and sell are ocean freight only, never locals. Buy, rebate and payable to line serve the agent's SOA; here they only say what the line's
 * freight invoice should be on a Collect shipment, until that invoice comes and takes over. On a Prepaid MBL RKS does not pay the freight.
 *
 *  Profit, Collect:  all sales invoices less all line invoices of the booking.
 *  Profit, Prepaid:  ocean freight sell less buy, plus the other sales less the line invoices.
 *  All without GST.
 *
 *  Money needed:  open bills, the freight of Collect shipments not billed yet, and the line's locals not billed yet.
 *  Money coming:  open invoices, the freight still to be invoiced (sell), and our locals still to be invoiced.
 *  Locals are learned: the average per container of the same line to the same place, from past bookings whose bills are in. With none, it says so.
 */
export const isFreightBill = (b: CrBill) => /(sea|ocean) freight/i.test(b.txt ?? '')
const isBoth = (b: CrBill) => isFreightBill(b) && /terminal handling|local charges|liner charges|delivery order/i.test(b.txt ?? '')
/** where the line's locals end: an ICD by its name, else the POD (the CFS makes no difference to the line) */
export const localPlace = (s: Ship) => (s.destKind === 'icd' || s.destKind === 'port' ? s.dest : s.pod_name)
const lineKey = (s: Ship) => `${(s.line ?? '').trim().toUpperCase()}|${localPlace(s)}`
/** a booking's locals are all in, not one stray charge */
const FULL_LOCAL = 10000
/** above this per container something else is in the amount, so it teaches nothing */
const MAX_LOCAL = 100000
const GST_FREIGHT = 1.05

export interface Terms { mbl: 'Collect' | 'Prepaid' | null; hbl: 'Collect' | 'Prepaid' | null }
const term = (v: string | null | undefined) => (/^collect/i.test(v ?? '') ? 'Collect' as const : /^prepaid/i.test(v ?? '') ? 'Prepaid' as const : null)

/** Per container to INR: one rate for every box, or each type's own. Null when a type has none. */
function freightInr(s: Ship, fx: number | null, pick: (r: NonNullable<Ship['rates']>[number]) => number | null): number | null {
  const rates = (s.rates ?? []).map((r) => ({ t: r.t, v: pick(r), usd: r.cur !== 'INR' })).filter((r) => r.v)
  if (!rates.length || (rates.some((r) => r.usd) && !fx)) return null
  const inr = (r: { v: number | null; usd: boolean }) => Number(r.v) * (r.usd ? fx! : 1)
  if (rates.length === 1) return inr(rates[0]) * s.n
  let sum = 0
  for (const b of s.boxes) { const r = rates.find((x) => x.t === b.s); if (!r) return null; sum += inr(r) }
  return s.boxes.length === s.n ? sum : null
}

export interface Avg { line: string; place: string; perBox: number; from: string[] }
export interface FundRow { ship: Ship; when: string | null; terms: Terms; /** freight to the line; for an NVOCC booking the slot cost */ freight: number | null; /** line locals; for an NVOCC booking terminal, port and haulage */ locals: number | null; coming: number | null; missing: string[] }
export interface FundWeek { key: string; label: string; bills: number; freight: number; locals: number; need: number; owed: number; toBill: number; come: number; gap: number; run: number }

export function fundsOf(r: Report) {
  const { data: d, today } = r, fx = d.fx ? Number(d.fx) : null
  const billsOf = new Map<string, CrBill[]>(), noAmount = new Map<string, number>()
  const add = (ff: string, b: CrBill) => { const l = billsOf.get(ff) ?? []; if (!l.some((x) => x.id === b.id)) billsOf.set(ff, [...l, b]) }
  for (const b of d.buys) if (b.ff) { const bill = b.zb ?? b.rd; if (bill) add(b.ff, bill); else noAmount.set(b.ff, (noAmount.get(b.ff) ?? 0) + 1) }
  for (const b of d.bkbills ?? []) if (b.ff) add(b.ff, b)
  const live = d.invoices, invOf = (id: string) => live.filter((i) => i.ff === id)

  /* what each line charges, and what we charge, per container to that place */
  const learn = (amount: (s: Ship) => number): Map<string, Avg> => {
    const by = new Map<string, { s: Ship; v: number }[]>()
    for (const s of r.ships) if (s.type === 'Import' && !s.nv && s.n > 0) { const v = amount(s) / s.n; if (v >= FULL_LOCAL && v <= MAX_LOCAL) by.set(lineKey(s), [...(by.get(lineKey(s)) ?? []), { s, v }]) }
    return new Map([...by].map(([k, l]) => [k, { line: l[0].s.line ?? '', place: localPlace(l[0].s), perBox: Math.round(l.reduce((a, x) => a + x.v * x.s.n, 0) / l.reduce((a, x) => a + x.s.n, 0)), from: l.map((x) => x.s.ref) }]))
  }
  const lineLocal = learn((s) => { const l = billsOf.get(s.id) ?? []; return l.some(isBoth) ? 0 : l.filter((b) => !isFreightBill(b)).reduce((a, b) => a + b.inr, 0) })
  const ourLocal = learn((s) => invOf(s.id).reduce((a, i) => a + Number(i.inr ?? i.total) - Number(i.frg ?? 0), 0))

  /* imports not arrived yet: their bills are still to come. Arrived ones are in the bills already open in Zoho. */
  const nvOf = new Map((d.nv_funds ?? []).map((x) => [x.ff, x]))
  const rows: FundRow[] = r.open.filter((s) => (s.nv ? nvOf.has(s.id) || s.stage !== 'arrived' : s.type === 'Import' && s.stage !== 'arrived') && !s.hold).map((s): FundRow => {
    if (s.nv) { const x = nvOf.get(s.id); return { ship: s, when: x?.day ?? s.eta, terms: { mbl: x?.terms ?? null, hbl: null }, freight: x?.slot ?? null, locals: x ? Number(x.other) : null, coming: x ? Number(x.coming) : null, missing: x?.missing ?? ['Slot cost'] } }
    const terms: Terms = { mbl: term(s.mbl_t), hbl: term(s.hbl_t) }, mine = billsOf.get(s.id) ?? [], missing: string[] = []
    const own = invOf(s.id), billedFr = own.some((i) => Number(i.fr ?? 0) > 1000), billedLo = own.reduce((a, i) => a + Number(i.inr ?? i.total) - Number(i.frg ?? 0), 0) / Math.max(1, s.n) >= FULL_LOCAL
    let freight: number | null = 0
    if (!mine.some(isFreightBill)) {
      if (!terms.mbl) { freight = null; missing.push('MBL freight terms') }
      else if (terms.mbl === 'Collect') { const v = freightInr(s, fx, (x) => x.line ?? x.buy); freight = v === null ? null : Math.round(v * GST_FREIGHT); if (v === null) missing.push('Buy') }
    }
    const a = lineLocal.get(lineKey(s)), o = ourLocal.get(lineKey(s))
    const locals = mine.some((b) => !isFreightBill(b) && b.inr / s.n >= FULL_LOCAL) || mine.some(isBoth) ? 0 : a ? a.perBox * s.n : null
    if (locals === null) missing.push(`${s.line ?? 'Line'} locals to ${localPlace(s)}`)
    let coming: number | null = 0
    if (!billedFr && (terms.hbl === 'Collect' || (!terms.hbl && terms.mbl === 'Collect'))) { const v = freightInr(s, fx, (x) => x.sell); if (v === null) { coming = null; missing.push('Sell') } else coming = Math.round(v * GST_FREIGHT) }
    if (coming !== null && !billedLo && o) coming += o.perBox * s.n
    else if (coming === null && !billedLo && o) coming = o.perBox * s.n
    if (!s.eta) missing.push('ETA')
    return { ship: s, when: s.eta, terms, freight, locals, coming, missing }
  }).filter((x) => !x.ship.nv || x.missing.length > 0 || !!(x.freight || x.locals || x.coming)).sort((a, b) => (a.when ?? '9999').localeCompare(b.when ?? '9999'))

  /* by week, Monday to Sunday; everything already due stands first */
  const monday = (iso: string) => { const x = new Date(`${iso.slice(0, 10)}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10) }
  const wk = new Map<string, FundWeek>()
  const at = (iso: string | null) => { const k = !iso ? 'zz' : iso <= today ? '00' : monday(iso) < today ? monday(today) : monday(iso); if (!wk.has(k)) wk.set(k, { key: k, label: '', bills: 0, freight: 0, locals: 0, need: 0, owed: 0, toBill: 0, come: 0, gap: 0, run: 0 }); return wk.get(k)! }
  at(today)
  for (const p of r.payable) at(p.due ?? today).bills += p.inr ?? 0
  // customers pay by the DO: an invoice of a ship still coming is expected by its ETA
  for (const x of r.receivable) { const s = x.ff ? r.open.find((y) => y.id === x.ff) : undefined; at(s && s.stage !== 'arrived' ? (s.nv && s.type === 'Export' ? s.etd : s.eta) : x.due && x.due > today ? x.due : today).owed += x.inr }
  for (const x of rows) { const w = at(x.when); w.freight += x.freight ?? 0; w.locals += x.locals ?? 0; w.toBill += x.coming ?? 0 }
  let run = 0
  const weeks = [...wk.values()].sort((a, b) => a.key.localeCompare(b.key)).map((w) => { const need = w.bills + w.freight + w.locals, come = w.owed + w.toBill; run += come - need; return { ...w, label: w.key === '00' ? 'Already due' : w.key === 'zz' ? 'No ETA yet' : w.key, need, come, gap: come - need, run } })
  const need = weeks.reduce((a, w) => a + w.need, 0), come = weeks.reduce((a, w) => a + w.come, 0)
  const next30 = weeks.filter((w) => w.key === '00' || (w.key !== 'zz' && daysBetween(today, w.key) <= 30))

  /* profit per booking */
  // 3360: the database works the profit out once for every screen; the rule below serves a report read before that and the tests
  const shipOf = new Map(r.ships.map((s) => [s.id, s]))
  const given = d.profit?.flatMap((p): ProfitRow[] => {
    const s = shipOf.get(p.ff), should = p.should === null ? null : Number(p.should), lineFr = Number(p.line_fr)
    return s ? [{ ship: s, terms: { mbl: p.terms, hbl: term(s.hbl_t) }, sales: Number(p.sales), cost: Number(p.cost), frMargin: p.margin === null ? null : Number(p.margin), profit: Number(p.profit), missing: p.missing, lineFr, should, diff: lineFr && should ? lineFr - should : null }] : []
  })
  const covers = d.profit_kinds, isGiven = (s: Ship) => !covers || covers.includes(s.nv ? 'nv' : 'ff')
  const worked = (which: (s: Ship) => boolean = () => true) => r.ships.filter((s) => !s.nv && which(s)).filter((s) => invOf(s.id).length > 0 || (billsOf.get(s.id) ?? []).length > 0).map((s): ProfitRow => {
    const terms: Terms = { mbl: term(s.mbl_t), hbl: term(s.hbl_t) }, bills = billsOf.get(s.id) ?? [], own = invOf(s.id), missing: string[] = []
    const sales = own.reduce((a, i) => a + Number(i.net ?? 0), 0), fr = own.reduce((a, i) => a + Number(i.fr ?? 0), 0), cost = bills.reduce((a, b) => a + Number(b.net ?? 0), 0)
    if (!terms.mbl) missing.push('MBL freight terms')
    const n0 = noAmount.get(s.id) ?? 0
    if (n0) missing.push(`Amount of ${n0} line invoice${n0 > 1 ? 's' : ''}`)
    if (!own.length) missing.push('Sales invoice')
    let frMargin: number | null = null
    if (terms.mbl === 'Prepaid') {
      const buy = freightInr(s, fx, (x) => x.buy), sell = freightInr(s, fx, (x) => x.sell)
      if (buy === null || sell === null) missing.push('Buy and sell'); else frMargin = sell - buy
      if (!bills.length) missing.push('Line local invoice')
    } else {
      if (!bills.some(isFreightBill)) missing.push('Line freight invoice')
      if (!bills.some((b) => !isFreightBill(b) || isBoth(b))) missing.push('Line local invoice')
    }
    const profit = terms.mbl === 'Prepaid' ? (frMargin ?? 0) + (sales - fr) - cost : sales - cost
    // the check: the line's freight invoice against what it should be
    const lineFr = bills.filter((b) => isFreightBill(b) && !isBoth(b)).reduce((a, b) => a + Number(b.net ?? 0), 0), should = terms.mbl === 'Collect' ? freightInr(s, fx, (x) => x.line ?? x.buy) : null
    return { ship: s, terms, sales, cost, frMargin, profit, missing, lineFr, should, diff: lineFr && should ? lineFr - should : null }
  })
  const profits = (given ? (covers ? [...given, ...worked((s) => !isGiven(s))] : given) : worked()).sort((a, b) => a.missing.length - b.missing.length || b.ship.ref.localeCompare(a.ship.ref))
  const done = profits.filter((p) => !p.missing.length), noBooking = d.profit_month ?? [], apart = noBooking.filter((x) => !x.open).reduce((a, x) => a + Number(x.inr), 0)
  return { rows, weeks, need, come, next30: { need: next30.reduce((a, w) => a + w.need, 0), come: next30.reduce((a, w) => a + w.come, 0) }, lineLocal: [...lineLocal.values()], ourLocal: [...ourLocal.values()], profits, done, profit: done.reduce((a, p) => a + p.profit, 0) + apart, /** costs of the months that belong to no booking (empty moves), already in the profit */ noBooking, apart, sales: done.reduce((a, p) => a + p.sales, 0), fx,
    noBuy: rows.filter((x) => x.missing.includes('Buy')).length, noSlot: rows.filter((x) => x.missing.includes('Slot cost')).length, noNvTerms: rows.filter((x) => x.missing.includes('Prepaid or Collect')).length, noTerms: rows.filter((x) => x.missing.includes('MBL freight terms')).length, noLocal: [...new Set(rows.flatMap((x) => x.missing.filter((m) => / locals to /.test(m))))] }
}
export interface ProfitRow { ship: Ship; terms: Terms; sales: number; cost: number; /** Prepaid: sell less buy */ frMargin: number | null; profit: number; missing: string[]; lineFr: number; should: number | null; diff: number | null }
export type Funds = ReturnType<typeof fundsOf>
