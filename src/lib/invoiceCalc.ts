/**
 * Live invoice figures for the editor (REQ-170/171). The database function `save_invoice` does the same sums when
 * the invoice is saved and is the one that counts; this exists so every figure updates as you type. The two share
 * their rules, and tests/invoice/calc.test.mjs covers the five cases in the spec (section 11).
 *
 *  - Tax type comes from the bill-to GSTIN's first two digits; with no GSTIN, from the party's state.
 *      home state (27)    -> CGST + SGST
 *      another state      -> IGST
 *      outside India      -> zero-rated export (LUT)
 *  - Kinetic: one invoice currency; a line in another currency converts at the exchange rate TYPED on that line.
 *  - RKS (C8): every line has its own currency and its own rate (INR per unit); the invoice currency (INR or USD) is what the total is stated in.
 *  - amount = qty x rate x ex. rate; taxable = amount - discount; tax = taxable x GST %.
 *  - Round-off to the nearest rupee, only on a rupee invoice.
 */

export type TaxType = 'IGST' | 'CGST_SGST' | 'ZERO_RATED_LUT'

const STATE_NAMES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh',
  '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep',
  '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
}
export const gstStateName = (code: string | null | undefined) => (code ? STATE_NAMES[code] ?? null : null)
const norm = (s: string) => s.trim().toLowerCase().replace(/ & /g, ' and ')
export function gstStateCodeFromName(name: string | null | undefined): string | null {
  if (!name) return null
  const n = norm(name)
  return Object.keys(STATE_NAMES).find((c) => norm(STATE_NAMES[c]) === n) ?? null
}

export interface BillTo {
  gstin?: string | null
  state?: string | null
  country?: string | null
  /** The party's GST treatment (Zoho's codes, Parties master, SQL 1268). Blank = worked out from the GSTIN, state and country. */
  gstTreatment?: string | null
}

/** SEZ units and developers: zero-rated supply, always IGST (never CGST + SGST); the GST % starts at 0 (supply under LUT). */
export const isSezTreatment = (t: string | null | undefined) => t === 'business_sez' || t === 'sez_developer'

export interface TaxContext {
  ok: true
  type: TaxType
  stateCode: string | null
  placeOfSupply: string
  /** "IGST · outside Maharashtra", the chip on the editor. */
  chip: string
}
export type TaxContextResult = TaxContext | { ok: false; error: string }

/** Which tax applies to this customer, or why it cannot be told. */
export function taxContextFor(b: BillTo, homeStateCode = '27'): TaxContextResult {
  const gstin = (b.gstin ?? '').trim().toUpperCase()
  let code: string | null = null
  if (/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) code = gstin.slice(0, 2)
  else code = gstStateCodeFromName(b.state)
  const country = (b.country ?? '').trim()
  // 17 Dec: the party's GST treatment decides first. Overseas = zero-rated export whatever the address says.
  if (b.gstTreatment === 'overseas' || (!code && !gstin && country && !/^(india|in|ind)$/i.test(country))) {
    return { ok: true, type: 'ZERO_RATED_LUT', stateCode: null, placeOfSupply: 'Outside India', chip: 'Zero-rated export · outside India' }
  }
  if (!code) return { ok: false, error: 'This customer has no GSTIN and no state, so the tax type cannot be worked out. Add one on the party first.' }
  const name = gstStateName(code) ?? `State ${code}`
  const home = gstStateName(homeStateCode) ?? 'Maharashtra'
  // SEZ unit or developer: zero-rated, IGST only. Deemed export: IGST only.
  if (isSezTreatment(b.gstTreatment)) return { ok: true, type: 'IGST', stateCode: code, placeOfSupply: name, chip: 'IGST · SEZ (zero-rated, LUT)' }
  if (b.gstTreatment === 'deemed_export') return { ok: true, type: 'IGST', stateCode: code, placeOfSupply: name, chip: 'IGST · deemed export' }
  return code === homeStateCode
    ? { ok: true, type: 'CGST_SGST', stateCode: code, placeOfSupply: name, chip: `CGST + SGST · ${home}` }
    : { ok: true, type: 'IGST', stateCode: code, placeOfSupply: name, chip: `IGST · outside ${home}` }
}

export interface EditorLine {
  key: string
  itemId: string | null
  name: string
  sac: string | null
  narration: string
  qty: number
  uom: string
  currency: string
  /** What 1 unit of the line currency is worth in the invoice currency (typed). 1 when the currencies match. */
  exRate: number
  rate: number
  discount: number
  /** RKS: the discount is a percentage (0 to 100, two decimals); the amount is worked out from it. */
  discountPct?: number
  gstRate: number
  source: 'booking' | 'rate_card' | 'typed' | 'local'
  validTo: string | null
}

export interface CalcLine {
  amount: number
  taxable: number
  igst: number
  cgst: number
  sgst: number
  total: number
}

/** To paise, half away from zero as the database does: 2343.825 is 2343.83, though the computer holds it a hair lower. */
export const r2 = (n: number) => { const c = Number((Math.abs(n) * 100).toPrecision(14)); return (n < 0 ? -1 : 1) * Math.round(c) / 100 || 0 }

/** RKS (C8): every line has its own currency and its own rate (INR per unit; INR lines 1). The invoice currency (INR or USD) is what the total is stated in.
 *  A USD invoice works the USD figure of an INR line out with the rate of its first USD line, so it needs one. 0 = no such line yet. */
export function invoiceRate(lines: EditorLine[], invoiceCurrency: string): number {
  if (invoiceCurrency === 'INR') return 1
  const first = lines.find((l) => l.currency === invoiceCurrency)
  return first && first.exRate > 0 ? first.exRate : 0
}
/** What one unit of the line's money is worth in the invoice currency. */
function toInvoice(l: EditorLine, invoiceCurrency: string, rks?: { rate: number }): number {
  if (!rks) return l.currency === invoiceCurrency ? 1 : l.exRate
  const inr = l.currency === 'INR' ? 1 : l.exRate
  if (invoiceCurrency === 'INR') return inr
  if (l.currency === invoiceCurrency) return 1
  return rks.rate > 0 ? inr / rks.rate : 0
}
/** The line in rupees before discount: qty x rate x its own ex. rate. */
export const lineInr = (l: EditorLine) => r2(l.qty * l.rate * (l.currency === 'INR' ? 1 : l.exRate))
/** The line in rupees after its discount (RKS discounts are percentages). */
export const lineTaxableInr = (l: EditorLine) => r2(lineInr(l) * (1 - Math.min(100, Math.max(0, l.discountPct ?? 0)) / 100))
/** Money per currency, as typed on the lines (after discount): the "USD 1,200 + INR 8,500" block. */
export function subtotalsByCurrency(lines: EditorLine[]): { currency: string; amount: number }[] {
  const m = new Map<string, number>()
  for (const l of lines) m.set(l.currency, r2((m.get(l.currency) ?? 0) + r2(l.qty * l.rate * (1 - Math.min(100, Math.max(0, l.discountPct ?? 0)) / 100))))
  return [...m.entries()].map(([currency, amount]) => ({ currency, amount }))
}

export function calcLine(l: EditorLine, invoiceCurrency: string, type: TaxType, rks?: { rate: number }): CalcLine {
  const ex = toInvoice(l, invoiceCurrency, rks)
  const amount = r2(l.qty * l.rate * ex)
  const discount = l.discountPct !== undefined ? r2((amount * r2(Math.min(100, Math.max(0, l.discountPct)))) / 100) : l.discount
  const taxable = r2(Math.max(0, amount - discount))
  const g = type === 'ZERO_RATED_LUT' ? 0 : l.gstRate
  const igst = type === 'IGST' ? r2((taxable * g) / 100) : 0
  const cgst = type === 'CGST_SGST' ? r2((taxable * g) / 200) : 0
  const sgst = cgst
  return { amount, taxable, igst, cgst, sgst, total: r2(taxable + igst + cgst + sgst) }
}

/** The rupee statement of a foreign-currency invoice (spec A14): GST is stated in INR. Each line's taxable value in the invoice currency
 *  is converted at the one typed rate (INR per unit), then GST is worked out on the rupee value. Totals add the lines; no round-off. */
export function inrStatement(lines: EditorLine[], invoiceCurrency: string, type: TaxType, rate: number, rks = false) {
  const ex = invoiceCurrency === 'INR' ? 1 : rate
  let taxable = 0, igst = 0, cgst = 0, sgst = 0
  for (const l of lines) {
    // a discount typed as an amount is in the invoice's currency: the same part of the rupees comes off
    const off = rks && l.discountPct === undefined && l.discount ? calcLine(l, invoiceCurrency, type, { rate }) : null
    const t = off ? r2(off.amount > 0 ? (lineInr(l) * off.taxable) / off.amount : 0) : rks ? lineTaxableInr(l) : r2(calcLine(l, invoiceCurrency, type).taxable * ex)
    const g = type === 'ZERO_RATED_LUT' ? 0 : l.gstRate
    taxable += t
    if (type === 'IGST') igst += r2((t * g) / 100)
    else if (type === 'CGST_SGST') { cgst += r2((t * g) / 200); sgst += r2((t * g) / 200) }
  }
  taxable = r2(taxable); igst = r2(igst); cgst = r2(cgst); sgst = r2(sgst)
  return { taxable, igst, cgst, sgst, tax: r2(igst + cgst + sgst), total: r2(taxable + igst + cgst + sgst) }
}

export interface Totals {
  taxable: number
  igst: number
  cgst: number
  sgst: number
  tax: number
  roundOff: number
  grand: number
}

export function calcTotals(lines: EditorLine[], invoiceCurrency: string, type: TaxType, rks?: { rate: number }): Totals {
  let taxable = 0, igst = 0, cgst = 0, sgst = 0
  for (const l of lines) {
    const c = calcLine(l, invoiceCurrency, type, rks)
    taxable += c.taxable
    igst += c.igst
    cgst += c.cgst
    sgst += c.sgst
  }
  taxable = r2(taxable); igst = r2(igst); cgst = r2(cgst); sgst = r2(sgst)
  const tax = r2(igst + cgst + sgst)
  const sum = r2(taxable + tax)
  const roundOff = invoiceCurrency === 'INR' ? r2(Math.round(sum) - sum) : 0
  return { taxable, igst, cgst, sgst, tax, roundOff, grand: r2(sum + roundOff) }
}

/** The tax summary by GST rate (the small table under the items on the PDF). */
export function summaryByRate(lines: EditorLine[], invoiceCurrency: string, type: TaxType, rks?: { rate: number }) {
  const m = new Map<number, { taxable: number; igst: number; cgst: number; sgst: number }>()
  for (const l of lines) {
    const c = calcLine(l, invoiceCurrency, type, rks)
    const rate = type === 'ZERO_RATED_LUT' ? 0 : l.gstRate
    const e = m.get(rate) ?? { taxable: 0, igst: 0, cgst: 0, sgst: 0 }
    e.taxable = r2(e.taxable + c.taxable); e.igst = r2(e.igst + c.igst); e.cgst = r2(e.cgst + c.cgst); e.sgst = r2(e.sgst + c.sgst)
    m.set(rate, e)
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, ...v }))
}

/** 85,000.00 — thousands grouping, two decimals, as in the sample invoice. */
export const money = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
function below1000(n: number): string {
  let r = ''
  if (n >= 100) { r = `${ONES[Math.floor(n / 100)]} Hundred`; n %= 100; if (n > 0) r += ' ' }
  if (n >= 20) r += TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '')
  else if (n > 0) r += ONES[n]
  return r
}
/** Same wording as the database function amount_in_words: lakh and crore for rupees, million and billion otherwise. */
const hyphenate = (s: string) => s.replace(/(Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety) (One|Two|Three|Four|Five|Six|Seven|Eight|Nine)/g, '$1-$2')
export function amountInWords(amount: number, cur = 'INR'): string {
  return hyphenate(amountInWordsRaw(amount, cur))
}
function amountInWordsRaw(amount: number, cur = 'INR'): string {
  const a = Math.abs(amount)
  let whole = Math.floor(a)
  let frac = Math.round((a - whole) * 100)
  if (frac === 100) { whole += 1; frac = 0 }
  const parts: string[] = []
  const add = (v: number, unit?: string) => { if (v > 0) parts.push(below1000(v) + (unit ? ` ${unit}` : '')) }
  let major: string, minor: string
  if (cur === 'INR') {
    major = 'Rupees'; minor = 'Paise'
    add(Math.floor(whole / 1e7), 'Crore'); add(Math.floor((whole % 1e7) / 1e5), 'Lakh'); add(Math.floor((whole % 1e5) / 1e3), 'Thousand'); add(whole % 1e3)
  } else {
    major = cur === 'USD' ? 'US Dollars' : cur; minor = cur === 'USD' ? 'Cents' : 'Subunits'
    add(Math.floor(whole / 1e9), 'Billion'); add(Math.floor((whole % 1e9) / 1e6), 'Million'); add(Math.floor((whole % 1e6) / 1e3), 'Thousand'); add(whole % 1e3)
  }
  let s = `${parts.length ? parts.join(' ') : 'Zero'} ${major}`
  if (frac > 0) s += ` and ${below1000(frac)} ${minor}`
  return `${s} Only`
}

/** A credit or debit note carries a reason (and is worth nothing without one) on every booking whose notes go by the RKS rule: RKS, and Kinetic's freight and NVOCC with the switch notes_like_rks. */
export const noteNeedsReason = (docType: string, o: { rksRules: boolean; klNvocc: boolean; notesFree: boolean }): boolean =>
  (docType === 'credit_note' || docType === 'debit_note') && (o.rksRules || (o.klNvocc && o.notesFree))
