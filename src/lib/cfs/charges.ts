/** Draft invoice lines for one container, priced from the job order's tariff. A line with no price in the tariff comes back with amount null (shown as "no price", counted as zero). */
export interface TLine { tariff_id: string; cargo_type: string; jo_type: string; size: string; item_name: string; rate: number | null; free_days: number | null }
export interface TAddon { tariff_id: string; label: string; size: string | null; rate: number | null; multiplier: number | null }
export interface ChargeBox { size: string | null; cargo: string | null; rms: boolean; below25: boolean; above25: boolean; scanning: boolean; destuff_load: 'destuff' | 'load' | null }
export interface Charge { label: string; amount: number | null }

const RMS = /rms/i
const BELOW = /(below|<|less).{0,6}25|25.{0,4}(below|<)/i
const ABOVE = /(above|>|more).{0,6}25|25.{0,4}(above|>)/i
const SCAN = /scan/i

export function draftCharges(c: ChargeBox, jo: { tariff_id: string | null; jo_type: string }, lines: TLine[], addons: TAddon[], storageDays = 0, storageRate: number | null = null): { rows: Charge[]; note: string } {
  const tid = jo.tariff_id
  if (!tid) return { rows: [], note: 'No tariff is linked to this job order: add one before invoicing.' }
  const ln = lines.find((l) => l.tariff_id === tid && l.size === (c.size ?? '') && l.cargo_type === (c.cargo ?? 'General') && (l.jo_type === jo.jo_type || l.jo_type === 'Any')) ?? lines.find((l) => l.tariff_id === tid && l.size === (c.size ?? ''))
  const out: Charge[] = [{ label: ln?.item_name ?? 'Handling', amount: ln?.rate ?? null }]
  const ad = addons.filter((a) => a.tariff_id === tid)
  const add = (on: boolean, re: RegExp, name: string) => {
    if (!on) return
    const a = ad.find((x) => re.test(x.label) && (!x.size || x.size === c.size)) ?? ad.find((x) => re.test(x.label))
    out.push({ label: a?.label ?? name, amount: a?.rate != null ? a.rate * (a.multiplier ?? 1) : null })
  }
  add(c.rms, RMS, 'RMS'); add(c.below25, BELOW, 'Examination below 25%'); add(c.above25, ABOVE, 'Examination above 25%'); add(c.scanning, SCAN, 'Scanning')
  add(c.destuff_load === 'destuff', /destuff/i, 'Destuffing'); add(c.destuff_load === 'load', /load/i, 'Loading')
  if (storageDays > 0) { const a = ad.find((x) => /storage/i.test(x.label)); out.push({ label: `Storage ${storageDays} day(s) after free days`, amount: storageRate != null ? storageRate * storageDays : a?.rate != null ? a.rate * storageDays : null }) }
  return { rows: out, note: ln ? '' : 'No handling rate found for this size in the tariff.' }
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
const two = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''))
const three = (n: number) => (n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + two(n % 100) : '') : two(n))
/** Amount in words, Indian grouping: "Rupees One Lakh Twenty Thousand Five Hundred and Fifty Paise Only". */
export function inWords(amount: number): string {
  const rupees = Math.floor(Math.round(amount * 100) / 100)
  const paise = Math.round((amount - rupees) * 100)
  const parts: string[] = []
  let n = rupees
  const crore = Math.floor(n / 10000000); n %= 10000000
  const lakh = Math.floor(n / 100000); n %= 100000
  const thou = Math.floor(n / 1000); n %= 1000
  if (crore) parts.push(three(crore) + ' Crore'); if (lakh) parts.push(two(lakh) + ' Lakh'); if (thou) parts.push(two(thou) + ' Thousand'); if (n) parts.push(three(n))
  const r = parts.length ? parts.join(' ') : 'Zero'
  return `Rupees ${r}${paise ? ` and ${two(paise)} Paise` : ''} Only`
}

export interface CuCounts { rms: number; below25: number; above25: number; destuff: number; load: number; scan: number }
/** Customs lines from the job-order counts: count x the per-container tariff rate (size of the first container). Missing price comes back null, never guessed. */
export function draftFromCounts(n: CuCounts, size: string | null, tariffId: string | null, addons: TAddon[]): Charge[] {
  if (!tariffId) return []
  const ad = addons.filter((a) => a.tariff_id === tariffId)
  const out: Charge[] = []
  const one = (cnt: number, re: RegExp, name: string) => {
    if (cnt <= 0) return
    const a = ad.find((x) => re.test(x.label) && (!x.size || x.size === (size ?? '').slice(0, 2))) ?? ad.find((x) => re.test(x.label))
    out.push({ label: `${a?.label ?? name} x ${cnt}`, amount: a?.rate != null ? a.rate * (a.multiplier ?? 1) * cnt : null })
  }
  one(n.rms, RMS, 'RMS'); one(n.below25, BELOW, 'Examination below 25%'); one(n.above25, ABOVE, 'Examination above 25%'); one(n.scan, SCAN, 'Scanning'); one(n.destuff, /destuff/i, 'Destuffing'); one(n.load, /load/i, 'Loading')
  return out
}

// =====================================================================================================================
// FJ3 / FJ4 / FJ5 (Fedrex job order update, 18 Dec): services per container, grouped per service on the invoice.
// Delivery type is on the job order (99%), a container can override it. Loaded takes the "Factory destuff" tariff line, Destuff takes "Destuff at CFS" (Dock destuff in the tariff).
// There is no Loading charge. Weighment, Fuel and congestion surcharge and Risk recovery are mandatory on every invoice.
// =====================================================================================================================
export interface TLineD { tariff_id: string; cargo_type: string; delivery: string; jo_type: string; size: string; item_name: string; rate: number | null; free_days: number | null }
export interface TAddonD { tariff_id: string; code: string; label: string; size: string | null; rate: number | null; multiplier: number | null }
export interface ChargeDef { id: string; code: string; name: string; sac: string; gst_rate: number; mandatory: boolean; active: boolean; sort: number; applies_to?: 'sales' | 'purchase' | 'both' | null }
export interface SvcBox { id: string; container_no: string; size: string | null; cargo: string | null; rms: boolean; below25: boolean; above25: boolean; scan_type: 'NA' | 'D' | 'M'; delivery_type: 'loaded' | 'destuff' | null; cfs_in_date: string | null; cfs_out_date: string | null; free_days: number | null }
export interface SvcRow { code: string; label: string; rate: number | null; qty: number; container_id: string | null; container_no: string | null; mandatory: boolean; note: string }

/** Names used when the charge master has not been loaded (they match the master's seed). */
export const FALLBACK_CHARGES: Record<string, string> = {
  handling: 'IMPORT HANDLING & TRANSPORTATION', weighment: 'CONTAINER WEIGHMENT CHARGES', risk_recovery: 'RISK RECOVERY CHARGES', fuel_congestion: 'FUEL & CONGESTION SURCHARGE CHARGES',
  exam_below25: 'CONTAINER EXAMINE CHARGES (UP TO 25%)', exam_above25: 'CONTAINER EXAMINE CHARGES (ABOVE 25%)', scan: 'CONTAINER SCANNING CHARGES', storage_per_day: 'STORAGE CHARGES',
}
export const MANDATORY_CODES = ['weighment', 'fuel_congestion', 'risk_recovery']
export const DELIVERY_TARIFF: Record<'loaded' | 'destuff', string> = { loaded: 'Factory destuff', destuff: 'Dock destuff' }
export const DELIVERY_LABEL: Record<'loaded' | 'destuff', string> = { loaded: 'Loaded (factory destuff)', destuff: 'Destuff at CFS' }
export const deliveryOf = (c: { delivery_type: 'loaded' | 'destuff' | null }, jo: { delivery_type: 'loaded' | 'destuff' | null }) => c.delivery_type ?? jo.delivery_type ?? null
const sz = (s: string | null | undefined) => { const n = (s ?? '').match(/^\d+/)?.[0]; return n === '45' ? '40' : n ?? '' }
const dayN = (a: string, b: string) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000)
/** Days chargeable as storage: gate-in is day 1, free days come off, a box that has left stops counting at CFS OUT. */
export function storageDays(c: { cfs_in_date: string | null; cfs_out_date: string | null; free_days: number | null }, today: string) {
  if (!c.cfs_in_date) return { from: null as string | null, to: null as string | null, total: 0, over: 0 }
  const to = (c.cfs_out_date ?? today).slice(0, 10)
  const total = dayN(c.cfs_in_date.slice(0, 10), to) + 1
  return { from: c.cfs_in_date.slice(0, 10), to, total, over: Math.max(0, total - (c.free_days ?? 0)) }
}

export function containerServices(c: SvcBox, jo: { tariff_id: string | null; jo_type: string; delivery_type: 'loaded' | 'destuff' | null }, ctx: { lines: TLineD[]; addons: TAddonD[]; defs: ChargeDef[]; storageRate: number | null; today: string }): { rows: SvcRow[]; notes: string[] } {
  const tid = jo.tariff_id
  const name = (code: string, fb?: string) => ctx.defs.find((d) => d.code === code)?.name ?? FALLBACK_CHARGES[code] ?? fb ?? code
  const notes: string[] = []
  // no tariff: the services still come, each without a rate, so the rates can be typed
  if (!tid) notes.push('The customer on the job order has no tariff for this CFS: type the rates, or add the tariff first.')
  const rows: SvcRow[] = []
  const push = (code: string, rate: number | null, qty: number, mandatory: boolean, note = '') => rows.push({ code, label: name(code), rate, qty, container_id: c.id, container_no: c.container_no, mandatory, note })
  // handling by delivery type
  const dv = deliveryOf(c, jo)
  if (!dv && tid) notes.push(`${c.container_no}: delivery type is not set on the job order; the Factory destuff handling rate is used.`)
  const want = DELIVERY_TARIFF[dv ?? 'loaded']
  const cand = ctx.lines.filter((l) => l.tariff_id === tid && sz(l.size) === sz(c.size))
  const score = (l: TLineD) => (l.delivery === want ? 4 : 0) + (l.cargo_type === (c.cargo ?? 'General') ? 2 : 0) + (l.jo_type === jo.jo_type ? 1 : l.jo_type === 'Any' ? 0.5 : 0)
  const h = [...cand].sort((a, b) => score(b) - score(a))[0]
  if (h && h.delivery !== want) notes.push(`${c.container_no}: the tariff has no "${want}" handling line for this size; "${h.delivery}" was used.`)
  push('handling', h?.rate ?? null, 1, false, h ? (h.rate == null ? 'no price in tariff' : '') : tid ? 'no handling line for this size in the tariff' : 'no tariff: type the rate')
  const ad = ctx.addons.filter((a) => a.tariff_id === tid)
  const addon = (code: string) => ad.find((a) => a.code === code && sz(a.size) === sz(c.size)) ?? ad.find((a) => a.code === code && !a.size) ?? ad.find((a) => a.code === code)
  const price = (code: string) => { const a = addon(code); return a?.rate != null ? a.rate * (a.multiplier ?? 1) : null }
  // mandatory on every invoice, from the tariff (a missing rate is a warning, never a silent zero)
  for (const code of MANDATORY_CODES) { const r = price(code); push(code, r, 1, true, r == null ? 'no price in tariff: type it' : ''); }
  if (!c.rms && c.below25) { const r = price('exam_below25'); push('exam_below25', r, 1, false, r == null ? 'no price in tariff: type it' : '') }
  if (!c.rms && c.above25) { const r = price('exam_above25'); push('exam_above25', r, 1, false, r == null ? 'no price in tariff: type it' : '') }
  if (c.scan_type !== 'NA') { const r = price('scan'); push('scan', r, 1, false, r == null ? 'no price in tariff: type it' : '') }
  const st = storageDays(c, ctx.today)
  if (st.over > 0) { const r = ctx.storageRate ?? price('storage_per_day'); push('storage_per_day', r, st.over, false, r == null ? 'no storage rate: type it' : '') }
  return { rows, notes }
}

export interface SvcLine { code: string; description: string; qty: number; rate: number | null; container_ids: string[]; mandatory: boolean; note: string }
/** One invoice line per service (and per rate): quantity = number of containers (days for storage). */
export function groupServices(rows: SvcRow[]): SvcLine[] {
  const out = new Map<string, SvcLine>()
  rows.forEach((r) => {
    const k = `${r.code}|${r.rate ?? 'x'}`
    const g = out.get(k)
    if (g) { g.qty += r.qty; if (r.container_id) g.container_ids.push(r.container_id); if (r.note && !g.note) g.note = r.note }
    else out.set(k, { code: r.code, description: r.label, qty: r.qty, rate: r.rate, container_ids: r.container_id ? [r.container_id] : [], mandatory: r.mandatory, note: r.note })
  })
  const order = (c: string) => { const i = ['handling', 'weighment', 'risk_recovery', 'exam_below25', 'exam_above25', 'scan', 'fuel_congestion', 'storage_per_day'].indexOf(c); return i < 0 ? 99 : i }
  return [...out.values()].sort((a, b) => order(a.code) - order(b.code))
}
