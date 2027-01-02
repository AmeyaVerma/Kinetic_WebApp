import { isFreightLine } from './freightDue.ts'

/**
 * The sales and purchase invoices of one booking against one another (Siddharth, 30 Dec: "it should show all the sales and purchase invoices compared to one another
 * by cross check"). Pure: what was billed to the customer beside what was billed to us, charge by charge, before GST, in rupees at each invoice's own rate; then what does not agree.
 * A charge pairs by its words, the way the database compares line charges (_charge_words, _charge_same).
 */
export interface SaleDoc { id: string; no: string; kind: string; draft: boolean; lines: { name: string; qty: number; rate: number; currency: string; inr: number }[] }
export interface BuyDoc { id: string; no: string; vendor: string | null; kind: string; /** a second copy of another file: never counted */ copyOf: string | null; read: boolean
  currency: string; taxable: number | null; charges: { name: string; cur: string; qty: number; rate: number }[]; notes: string[] }
export type Group = 'freight' | 'local'
export interface MatchRow { name: string; sale: number | null; buy: number | null; /** the bill's own currency when it is not rupees and there is no rate to turn it with */ buyIn?: string; saleText: string; buyText: string }
export interface MatchGroup { key: Group; rows: MatchRow[]; sale: number | null; buy: number | null; /** part of the purchase side could not be read, so there is no total to compare */ open: boolean }
export interface Match { groups: MatchGroup[]; checks: { tone: 'bad' | 'warn'; text: string }[]; ok: boolean }

const SKIP = new Set(['CHARGE', 'CHARGES', 'FEE', 'FEES', 'COST', 'COSTS', 'IMPORT', 'EXPORT', 'PORT', 'AT', 'OF', 'AND', 'THE', 'FOR', 'ON', 'TO', 'LINE', 'ADMIN', 'DESTINATION', 'ORIGIN', 'MANIFEST', 'MANIFESTATION'])
export const chargeWords = (p: string): string[] => [...new Set(p.toUpperCase().replace(/HOUSE (B\/?L|BILL OF LADING)|HB\/L|H\.B\/?L/g, 'HBL').replace(/\bB\/L\b/g, 'BL').replace(/\b(O|D)?THC\b/g, 'TERMINAL HANDLING')
  .replace(/DOCUMENTATION|\bD\/?O\b/g, 'DELIVERY ORDER').replace(/SEAFREIGHT/g, 'SEA FREIGHT').split(/[^A-Z0-9]+/).filter((w) => w.length > 1 && !SKIP.has(w)))]
/** How alike two charges are: 0 when they are not the same charge. */
export function alike(a: string, b: string): number {
  const x = chargeWords(a), y = chargeWords(b)
  if (!x.length || !y.length) return 0
  const both = x.filter((w) => y.includes(w)).length
  return both * 2 > Math.min(x.length, y.length) ? both / Math.max(x.length, y.length) : 0
}
const r2 = (n: number) => Math.round(n * 100) / 100
const sum = (l: (number | null)[]) => r2(l.reduce<number>((a, n) => a + (n ?? 0), 0))
const num = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const rs = (n: number) => `₹${num(r2(n))}`
const each = (l: { qty: number; rate: number; cur: string }[]) => l.map((x) => `${num(x.qty)} × ${x.cur === 'INR' ? '₹' : `${x.cur} `}${num(x.rate)}`).join(' + ')
type Unit = { qty: number; rate: number; cur: string }
type Building = MatchRow & { s: Unit[]; b: Unit[] }
/** The line's own freight invoice, or a charge on it named freight. */
const saleGroup = (name: string): Group => (isFreightLine(name) || /^endorsement$/i.test(name.trim()) ? 'freight' : 'local')

/** The charges of one purchase invoice in rupees, and what its total holds beyond them. The bill's total is in rupees: what its rupee charges leave over is its charges in dollars, at the bill's own rate. */
export function billLines(b: BuyDoc): { lines: { name: string; qty: number; rate: number; cur: string; inr: number | null }[]; left: number } {
  const net = b.currency === 'INR' ? b.taxable : null, lines = b.charges.filter((c) => c.qty * c.rate > 0)
  const inr = sum(lines.filter((c) => c.cur === 'INR').map((c) => c.qty * c.rate)), usd = sum(lines.filter((c) => c.cur !== 'INR').map((c) => c.qty * c.rate)), fx = usd > 0 && net !== null && net - inr > 0 ? (net - inr) / usd : null
  const good = fx !== null && fx > 60 && fx < 130 // a charge that was not read would make a rate nobody uses
  const got = usd > 0 ? (good ? net : null) : inr
  return { lines: lines.map((c) => ({ ...c, inr: c.cur === 'INR' ? c.qty * c.rate : good ? c.qty * c.rate * fx! : null })), left: net !== null && got !== null && net - got > 1 ? r2(net - got) : 0 }
}

export function matchInvoices(sales: SaleDoc[], all: BuyDoc[], opts: { /** the agent collects the freight, so none is billed here */ noFreight?: boolean } = {}): Match {
  const buys = all.filter((b) => !b.copyOf), checks: Match['checks'] = []
  const groups: MatchGroup[] = (['freight', 'local'] as const).map((key) => {
    const mine = buys.filter((b) => (b.kind === 'freight') === (key === 'freight'))
    const rows: Building[] = []
    const rowFor = (name: string, side: 'sale' | 'buy'): Building => {
      const best = rows.map((r) => ({ r, p: r.name.trim().toUpperCase() === name.trim().toUpperCase() ? 2 : side === 'buy' ? alike(r.name, name) : 0 })).filter((x) => x.p > 0).sort((a, z) => z.p - a.p)[0]
      if (best) return best.r
      const r: Building = { name, sale: null, buy: null, saleText: '', buyText: '', s: [], b: [] }
      rows.push(r)
      return r
    }
    for (const l of sales.flatMap((s) => s.lines).filter((l) => saleGroup(l.name) === key)) { const r = rowFor(l.name, 'sale'); r.sale = r2((r.sale ?? 0) + l.inr); r.s.push({ qty: l.qty, rate: l.rate, cur: l.currency }) }
    let open = false
    for (const b of mine) {
      const net = b.currency === 'INR' ? b.taxable : null, lines = b.charges.filter((c) => c.qty * c.rate > 0)
      if (net === null) open = true
      if (!lines.length) { // only the total was read, or nothing at all
        if (net !== null) { const r = rowFor(key === 'freight' && rows.some((x) => isFreightLine(x.name)) ? rows.find((x) => isFreightLine(x.name))!.name : `Invoice ${b.no}`, 'buy'); r.buy = r2((r.buy ?? 0) + net); r.buyText = r.buyText || `Invoice ${b.no}, total only` }
        continue
      }
      const bl = billLines(b)
      for (const c of bl.lines) {
        const r = rowFor(c.name, 'buy')
        if (c.inr === null) r.buyIn = `${c.cur} ${num(c.qty * c.rate)}`
        else r.buy = r2((r.buy ?? 0) + c.inr)
        r.b.push({ qty: c.qty, rate: c.rate, cur: c.cur })
      }
      if (bl.left) { const r = rowFor(`Other charges on ${b.no}`, 'buy'); r.buy = r2((r.buy ?? 0) + bl.left); r.buyText = 'not read one by one' }
    }
    for (const r of rows) { r.saleText = r.saleText || each(r.s); r.buyText = r.buyText || each(r.b) }
    const sold = rows.some((r) => r.sale !== null)
    return { key, rows: rows.map((r): MatchRow => ({ name: r.name, sale: r.sale, buy: r.buy, buyIn: r.buyIn, saleText: r.saleText, buyText: r.buyText })), sale: sold ? sum(rows.map((r) => r.sale)) : null, buy: mine.some((b) => b.currency === 'INR' && b.taxable !== null) ? sum(mine.map((b) => (b.currency === 'INR' ? b.taxable : null))) : null, open }
  }).filter((g) => g.rows.length || buys.some((b) => (b.kind === 'freight') === (g.key === 'freight'))) as MatchGroup[]

  const has = (k: Group) => groups.find((g) => g.key === k)
  const WORD = { freight: 'freight', local: 'local charges' } as const
  for (const k of ['freight', 'local'] as const) {
    const g = has(k), any = buys.some((b) => (b.kind === 'freight') === (k === 'freight'))
    if (g?.sale != null && !any) checks.push({ tone: 'warn', text: `The customer is billed for ${WORD[k]}, but no purchase invoice for ${WORD[k]} is uploaded.` })
    if (any && g && g.sale === null && !(k === 'freight' && opts.noFreight)) checks.push({ tone: 'bad', text: `We are billed for ${WORD[k]}, but the customer is not billed for ${WORD[k]} yet.` })
    if (g && g.sale !== null && g.buy !== null && g.buy > g.sale + 1) checks.push({ tone: 'bad', text: `${k === 'freight' ? 'Freight' : 'Local charges'}: we are billed ${rs(g.buy - g.sale)} more than the customer.` })
    if (g && g.sale !== null) for (const r of g.rows) {
      if (r.sale === null && (r.buy ?? 0) > 0 && !/^(Invoice|Other charges on) /.test(r.name)) checks.push({ tone: 'bad', text: `${r.name}: ${rs(r.buy!)} on the purchase side, not billed to the customer.` })
      else if (r.sale !== null && r.buy !== null && r.buy > r.sale + 1 && !(g.rows.length === 1)) checks.push({ tone: 'warn', text: `${r.name}: we are billed ${rs(r.buy - r.sale)} more than the customer.` })
    }
  }
  for (const b of buys) {
    if (!b.read || (b.taxable === null && !b.charges.length)) checks.push({ tone: 'warn', text: `${b.no}: the amounts are not read yet, so it is not compared. Open its PDF.` })
    for (const n of b.notes) checks.push({ tone: 'warn', text: `${b.no}: ${n}` })
  }
  for (const c of all.filter((b) => b.copyOf)) checks.push({ tone: 'warn', text: `${c.no} is a second copy of ${c.copyOf}. It is not counted twice.` })
  return { groups, checks, ok: groups.length > 0 && sales.length > 0 && buys.length > 0 && !checks.length }
}
