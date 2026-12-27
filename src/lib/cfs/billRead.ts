import type { LineInvoice } from '../lineInvoice'

/** Turns what was read from a vendor's bill into the Fedrex bill form: which vendor, which charges, which GST. Pure, so it can be tested. */
export interface VendorLite { id: string; name: string; legal_name?: string | null; gstin?: string | null }
const plain = (s: string) => s.toUpperCase().replace(/&/g, ' AND ').replace(/\b(PVT|PRIVATE|LTD|LIMITED|LLP|CO|COMPANY|INDIA|THE|M\/S)\b/g, ' ').replace(/[^A-Z0-9]+/g, ' ').trim()
const GSTIN = /\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/g

/** GSTIN on the paper first (never Fedrex's own), then the longest vendor name printed on it. */
export function vendorOnBill(text: string, vendors: VendorLite[], ownGstin = ''): VendorLite | null {
  const nos = new Set((text.toUpperCase().match(GSTIN) ?? []).filter((g) => g !== ownGstin.trim().toUpperCase()))
  const byNo = vendors.filter((v) => v.gstin && nos.has(v.gstin.trim().toUpperCase()))
  if (byNo.length === 1) return byNo[0]
  const t = ` ${plain(text)} `
  const pool = byNo.length ? byNo : vendors
  const hit = pool.map((v) => ({ v, n: Math.max(...[v.name, v.legal_name ?? ''].map((x) => { const p = plain(x); return p.length >= 5 && t.includes(` ${p} `) ? p.length : 0 })) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n)
  return hit.length && (hit.length === 1 || hit[0].n > hit[1].n) ? hit[0].v : byNo[0] ?? null
}

export interface ChargeLite { id: string; code: string; name: string; sac: string; gst_rate: number; active: boolean; applies_to?: 'sales' | 'purchase' | 'both' | null }
export interface BillLine { charge_id: string; charge_code: string; description: string; container_id: string; qty: string; rate: string; gst_rate: string; sac: string }
export const blankBillLine = (): BillLine => ({ charge_id: '', charge_code: '', description: '', container_id: '', qty: '1', rate: '', gst_rate: '18', sac: '996711' })
const STOP = new Set(['CHARGE', 'CHARGES', 'FEE', 'FEES', 'PER', 'FOR', 'AND', 'OF'])
const words = (s: string) => plain(s).split(' ').filter((w) => w.length > 1 && !STOP.has(w)).map((w) => w.replace(/(ING|S)$/, ''))

/** the charge of the master that this printed line most likely is; nothing when it is not clear */
export function chargeOf(name: string, defs: ChargeLite[]): ChargeLite | null {
  const w = words(name); if (!w.length) return null
  const all = defs.filter((d) => d.active && d.applies_to !== 'sales').map((d) => { const x = words(d.name); const same = x.filter((k) => w.includes(k)).length; return { d, s: x.length ? (2 * same) / (x.length + w.length) : 0 } }).sort((a, b) => b.s - a.s)
  return all[0]?.s >= 0.6 && (all.length === 1 || all[0].s > all[1].s) ? all[0].d : null
}

const r2 = (n: number) => Math.round(n * 100) / 100
/** GST rate the paper works out to, as one of the real rates */
export const gstRateOf = (taxable: number | null, gst: number | null) => {
  if (!taxable || gst === null) return 18
  const p = (gst / taxable) * 100
  return [0, 5, 12, 18, 28, 40].reduce((a, b) => (Math.abs(b - p) < Math.abs(a - p) ? b : a))
}
/** "1 Container transportation 996511 2 6,000.00 12,000.00": the plain table of a transporter's or a yard's own bill, which the shipping line reader does not know. A row counts only when quantity x rate is its amount. */
export function plainRows(text: string[]): { name: string; sac: string | null; qty: number; rate: number }[] {
  const n = (s: string | undefined) => (s && /^[\d,]+(\.\d{1,3})?$/.test(s) ? Number(s.replace(/,/g, '')) : NaN)
  return text.flatMap((l) => {
    const w = l.replace(/[₹|]|\bRs\.?/g, ' ').trim().split(/\s+/)
    if (/^\d{1,3}[.)]?$/.test(w[0])) w.shift()
    for (let i = 1; i < w.length - 2; i++) {
      const j = /^[A-Za-z]{2,5}\.?$/.test(w[i + 1]) ? i + 2 : i + 1 // "3 Nos 500 1,500"
      const qty = n(w[i]), rate = n(w[j]), amt = n(w[j + 1])
      if (!(qty > 0 && qty < 10000 && rate > 0 && Math.abs(qty * rate - amt) < 0.5)) continue
      const sac = i > 1 && /^(99\d{2,4}|\d{8})$/.test(w[i - 1]) ? w[i - 1] : null; const name = w.slice(0, sac ? i - 1 : i).join(' ')
      return /[A-Za-z]{3}/.test(name) ? [{ name, sac, qty, rate }] : []
    }
    return []
  })
}
export function billLines(read: LineInvoice, defs: ChargeLite[], text: string[] = []): BillLine[] {
  const rate = gstRateOf(read.taxable, read.gst)
  const make = (name: string, qty: number, unit: number): BillLine => { const d = chargeOf(name, defs); return { ...blankBillLine(), charge_id: d?.id ?? '', charge_code: d?.code ?? '', description: d?.name ?? name, qty: String(qty), rate: String(r2(unit)), gst_rate: String(rate), sac: d?.sac ?? '996711' } }
  const inr = read.charges.filter((c) => (c.inr ?? 0) > 0)
  const got = r2(inr.reduce((s, c) => s + (c.inr ?? 0), 0))
  // the lines are used only when they add up to the paper; otherwise one line with the paper's own taxable amount
  if (inr.length && (read.taxable === null || Math.abs(got - read.taxable) <= 1)) return inr.map((c) => { const q = c.qty && c.qty > 0 && Math.abs(r2((c.inr ?? 0) / c.qty) * c.qty - (c.inr ?? 0)) < 0.01 ? c.qty : 1; return make(c.name, q, (c.inr ?? 0) / q) })
  const rows = plainRows(text)
  if (rows.length && read.taxable !== null && Math.abs(rows.reduce((s, r) => s + r.qty * r.rate, 0) - read.taxable) <= 1) return rows.map((r) => ({ ...make(r.name, r.qty, r.rate), ...(r.sac ? { sac: r.sac } : {}) }))
  const base = read.taxable ?? (read.total !== null && read.gst !== null ? r2(read.total - read.gst) : null)
  return base ? [make(read.charges[0]?.name ?? 'As per bill', 1, base)] : [blankBillLine()]
}
/** what differs between the paper and the form, in words for the person who checks it */
export function paperDiffers(read: LineInvoice, sub: number, gst: number): string[] {
  const out: string[] = []
  const f = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  if (read.taxable !== null && Math.abs(read.taxable - sub) > 1) out.push(`Before GST the paper says ₹ ${f(read.taxable)}, the lines come to ₹ ${f(sub)}.`)
  if (read.total !== null && Math.abs(read.total - (sub + gst)) > 1) out.push(`The paper's total is ₹ ${f(read.total)}, this bill comes to ₹ ${f(sub + gst)}.`)
  if (read.currency && read.currency !== 'INR') out.push(`The paper is in ${read.currency}. Type the rupee amounts.`)
  return out
}
