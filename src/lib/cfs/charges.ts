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
// There is no Loading charge. No charge is mandatory (Sandesh, 27 Dec 2026): weighment, fuel and congestion and risk recovery come when the tariff has a rate for them, or when the charge master says "comes on every proforma", and may be taken off.
// =====================================================================================================================
export interface TLineD { tariff_id: string; cargo_type: string; delivery: string; jo_type: string; size: string; item_name: string; rate: number | null; free_days: number | null }
export interface TAddonD { tariff_id: string; code: string; label: string; size: string | null; unit?: string | null; rate: number | null; multiplier: number | null }
export interface ChargeDef { id: string; code: string; name: string; sac: string; gst_rate: number; mandatory: boolean; active: boolean; sort: number; default_rate?: number | null; default_rate40?: number | null; applies_to?: 'sales' | 'purchase' | 'both' | null }
export interface SvcBox { id: string; container_no: string; size: string | null; cargo: string | null; rms: boolean; below25: boolean; above25: boolean; scan_type: 'NA' | 'D' | 'M'; delivery_type: 'loaded' | 'destuff' | null; cfs_in_date: string | null; cfs_out_date: string | null; free_days: number | null }
export interface SvcRow { code: string; label: string; rate: number | null; qty: number; container_id: string | null; container_no: string | null; size: string; note: string }

/** Names used when the charge master has not been loaded (they match the master's seed). */
export const FALLBACK_CHARGES: Record<string, string> = {
  handling: 'IMPORT HANDLING & TRANSPORTATION', weighment: 'CONTAINER WEIGHMENT CHARGES', risk_recovery: 'RISK RECOVERY CHARGES', fuel_congestion: 'FUEL & CONGESTION SURCHARGE CHARGES',
  exam_below25: 'CONTAINER EXAMINE CHARGES (UP TO 25%)', exam_above25: 'CONTAINER EXAMINE CHARGES (ABOVE 25%)', scan: 'CONTAINER SCANNING CHARGES', storage_per_day: 'STORAGE CHARGES',
}
/** come by themselves when the tariff has a rate for them */
export const USUAL_CODES = ['weighment', 'fuel_congestion', 'risk_recovery']
/** come only when they were done, or by the days */
const BY_EVENT = ['handling', 'exam_below25', 'exam_above25', 'scan', 'storage_per_day']
export const DELIVERY_TARIFF: Record<'loaded' | 'destuff', string> = { loaded: 'Factory destuff', destuff: 'Dock destuff' }
export const DELIVERY_LABEL: Record<'loaded' | 'destuff', string> = { loaded: 'Loaded (factory destuff)', destuff: 'Destuff at CFS' }
export const deliveryOf = (c: { delivery_type: 'loaded' | 'destuff' | null }, jo: { delivery_type: 'loaded' | 'destuff' | null }) => c.delivery_type ?? jo.delivery_type ?? null
const sz = (s: string | null | undefined) => { const n = (s ?? '').match(/^\d+/)?.[0]; return n === '45' ? '40' : n ?? '' }
/** A tariff charge "per TEU" with one rate for every size: a 40 ft box (45 ft too) is two TEU and is charged twice (Siddharth, 30 Dec 2026). A rate typed for the 40 ft itself is already the price of the box. */
export function perTeu(addons: { tariff_id: string; code: string; size: string | null; unit?: string | null; rate: number | null }[], tid: string | null | undefined, code: string, size?: string | null): boolean {
  const mine = tid ? addons.filter((a) => a.tariff_id === tid && a.code === code) : []
  if (size && mine.some((a) => a.size && sz(a.size) === sz(size))) return false
  return mine.some((a) => !a.size && a.rate != null && /\bTEU\b/i.test(a.unit ?? ''))
}
export const teuOf = (size: string | null | undefined) => (sz(size) === '40' ? 2 : 1)
export const TEU_NOTE = 'Per TEU: a 40 ft counts twice'
const dayN = (a: string, b: string) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86400000)
/** Days chargeable as storage: gate-in is day 1, free days come off, a box that has left stops counting at CFS OUT. */
export function storageDays(c: { cfs_in_date: string | null; cfs_out_date: string | null; free_days: number | null }, today: string) {
  if (!c.cfs_in_date) return { from: null as string | null, to: null as string | null, total: 0, over: 0 }
  const to = (c.cfs_out_date ?? today).slice(0, 10)
  const total = dayN(c.cfs_in_date.slice(0, 10), to) + 1
  return { from: c.cfs_in_date.slice(0, 10), to, total, over: Math.max(0, total - (c.free_days ?? 0)) }
}

export interface Slab { tariff_id: string; day_from: number; day_to: number | null; rate20: number | null; rate40: number | null }
export const slabText = (s: Pick<Slab, 'day_from' | 'day_to'>, afterFree: boolean) => `${s.day_to == null ? `DAY ${s.day_from} ONWARDS` : s.day_to === s.day_from ? `DAY ${s.day_from}` : `DAY ${s.day_from} TO ${s.day_to}`}${afterFree ? ' AFTER FREE DAYS' : ''}`
/** Storage multiples of a tariff, as in the Fedrex quotations: three times for ODC, flat rack and open top; twice for reefer, HAZ and tank. */
export const STORAGE_TIMES = [{ code: 'storage_mult_3x', label: 'Storage for ODC, FR and OT', what: 'ODC, FR or OT' }, { code: 'storage_mult_2x', label: 'Storage for Reefer, HAZ and Tank', what: 'Reefer, HAZ or Tank' }] as const
export const storageKind = (b: { size: string | null; cargo?: string | null }) =>
  /^odc$/i.test(b.cargo ?? '') || /(OT|FR)$/i.test(b.size ?? '') ? STORAGE_TIMES[0] : /^(reefer|haz)/i.test(b.cargo ?? '') || /(RF|RE|RH|TK)$/i.test(b.size ?? '') ? STORAGE_TIMES[1] : null
/** The multiple is on the 20 ft rate, for a 40 ft box too, not on top of the 40 ft rate (Siddharth, 28 Dec 2026: 40 ft ODC is 3 times the 20 ft rate, not 6). It never comes out below the box's ordinary rate. */
export const timesRate = (times: number, rate20: number | null, own: number | null) => (rate20 == null ? null : Math.max(times * rate20, own ?? 0))
/** Storage of the days after `done` (days already billed, or the free days if more) up to `total`, slab by slab. Without slabs: one rate per day. A tariff counts its slabs from the first day after the free days, or from the day of CFS IN. */
export function storageParts(o: { slabs: Slab[]; from: 'after_free' | 'day_one'; free: number; total: number; done?: number; size: string | null; flat: number | null; times?: number | null }): { days: number; rate: number | null; text: string }[] {
  const start = Math.max(o.free, o.done ?? 0)
  if (o.total <= start) return []
  if (!o.slabs.length) return [{ days: o.total - start, rate: o.times ? timesRate(o.times, o.flat, o.flat) : o.flat, text: '' }]
  const shift = o.from === 'after_free' ? o.free : 0
  return [...o.slabs].sort((a, b) => a.day_from - b.day_from).flatMap((s) => {
    const n = Math.min(o.total, (s.day_to ?? Infinity) + shift) - Math.max(start, s.day_from - 1 + shift)
    const rate = sz(o.size) === '40' ? s.rate40 : s.rate20
    // days a table gives free (rate 0) are no line on the invoice
    return n > 0 && rate !== 0 ? [{ days: n, rate: o.times ? timesRate(o.times, s.rate20, rate) : rate, text: slabText(s, shift > 0) }] : []
  })
}
/** The charge master's standard rate; one rate typed counts for both sizes. */
export const standardRate = (d: Pick<ChargeDef, 'default_rate' | 'default_rate40'> | undefined, size: string | null | undefined): number | null => (sz(size) === '40' ? d?.default_rate40 ?? d?.default_rate : d?.default_rate) ?? null
export const STANDARD_NOTE = 'standard rate, not in the tariff'

/** What earlier invoices of this job order already hold for one box. */
export interface Billed { storage_to: string | null; scanned: boolean; below25: boolean; above25: boolean }
export interface SvcCtx { lines: TLineD[]; addons: TAddonD[]; defs: ChargeDef[]; storageRate: number | null; slabs?: Slab[]; storageFrom?: 'after_free' | 'day_one'; freeDays?: number | null; /** the tariff storage comes from, when it is not the job order's own */ storageTid?: string | null; storageName?: string; today: string; billed?: Map<string, Billed> }
/** Services of one box, storage up to `ctx.today` (on an invoice: the expected delivery date). A box that is on an earlier invoice gets only what came after it: more storage days, a scan or an examination. */
export function containerServices(c: SvcBox, jo: { tariff_id: string | null; jo_type: string; delivery_type: 'loaded' | 'destuff' | null }, ctx: SvcCtx): { rows: SvcRow[]; notes: string[] } {
  const tid = jo.tariff_id
  const def = (code: string) => ctx.defs.find((d) => d.code === code)
  const name = (code: string) => def(code)?.name ?? FALLBACK_CHARGES[code] ?? code
  const notes: string[] = []; const before = ctx.billed?.get(c.id)
  // no tariff: the services still come, each without a rate, so the rates can be typed
  if (!tid) notes.push('The customer on the job order has no tariff for this CFS: type the rates, or add the tariff first.')
  const rows: SvcRow[] = []
  const push = (code: string, rate: number | null, qty: number, note = '', label = name(code)) => rows.push({ code, label, rate, qty, container_id: c.id, container_no: c.container_no, size: sz(c.size), note })
  const ad = ctx.addons.filter((a) => a.tariff_id === tid)
  const price = (code: string) => { const mine = ad.filter((a) => a.code === code); const a = mine.find((x) => x.size && sz(x.size) === sz(c.size)) ?? mine.find((x) => !x.size); return a?.rate != null ? a.rate * (a.multiplier ?? 1) : null }
  const done = (code: string, extra = '') => { const r = price(code); const s = r ?? standardRate(def(code), c.size); const two = perTeu(ad, tid, code, c.size) && teuOf(c.size) === 2; push(code, s, two ? 2 : 1, [two ? TEU_NOTE : '', r != null ? '' : s != null ? STANDARD_NOTE : 'no price in tariff: type it', extra].filter(Boolean).join('; ')) }
  if (!before) {
    // handling by delivery type
    const dv = deliveryOf(c, jo)
    if (!dv && tid) notes.push(`${c.container_no}: delivery type is not set on the job order; the Factory destuff handling rate is used.`)
    const want = DELIVERY_TARIFF[dv ?? 'loaded']
    const cand = ctx.lines.filter((l) => l.tariff_id === tid && sz(l.size) === sz(c.size))
    const score = (l: TLineD) => (l.delivery === want ? 4 : 0) + (l.cargo_type === (c.cargo ?? 'General') ? 2 : 0) + (l.jo_type === jo.jo_type ? 1 : l.jo_type === 'Any' ? 0.5 : 0)
    const h = [...cand].sort((a, b) => score(b) - score(a))[0]
    if (h && h.delivery !== want) notes.push(`${c.container_no}: the tariff has no "${want}" handling line for this size; "${h.delivery}" was used.`)
    if (h && c.cargo && !/^(general|dry)$/i.test(c.cargo) && h.cargo_type !== c.cargo) notes.push(`${c.container_no} is ${c.cargo}: the tariff has no handling rate for ${c.cargo}, so the ${h.cargo_type} rate is used. Check it.`)
    push('handling', h?.rate ?? null, 1, h ? (h.rate == null ? 'no price in tariff' : '') : tid ? 'no handling line for this size in the tariff' : 'no tariff: type the rate')
    const always = ctx.defs.filter((d) => d.mandatory && d.active && d.applies_to !== 'purchase' && !BY_EVENT.includes(d.code)).map((d) => d.code)
    for (const code of new Set([...USUAL_CODES.filter((x) => price(x) != null), ...always])) done(code)
  }
  if (!c.rms && c.below25 && !before?.below25 && !before?.above25) done('exam_below25')
  if (!c.rms && c.above25 && !before?.above25) done('exam_above25', before?.below25 ? 'the examination up to 25% is on an earlier invoice' : '')
  if (c.scan_type !== 'NA' && !before?.scanned) done('scan')
  const st = storageDays({ ...c, free_days: c.free_days ?? ctx.freeDays ?? 0 }, ctx.today)
  if (st.from) {
    const paid = before?.storage_to ? dayN(st.from, before.storage_to.slice(0, 10)) + 1 : 0
    const from = ctx.storageTid ?? tid
    const kind = storageKind(c); const times = kind ? ctx.addons.find((a) => a.tariff_id === from && a.code === kind.code)?.multiplier ?? null : null
    const parts = storageParts({ times, slabs: (ctx.slabs ?? []).filter((s) => s.tariff_id === from), from: ctx.storageFrom ?? 'after_free', free: c.free_days ?? ctx.freeDays ?? 0, total: st.total, done: paid, size: c.size, flat: ctx.storageRate ?? (from === tid ? price('storage_per_day') : null) })
    if (parts.length && from !== tid && ctx.storageName) notes.push(`Storage comes from the table "${ctx.storageName}": the customer's own tariff has no storage rate.`)
    if (parts.length && kind && !times) notes.push(`${c.container_no} is ${kind.what}: the tariff has no storage multiple for it, so the ordinary rate is used. Check it.`)
    parts.forEach((p) => push('storage_per_day', p.rate, p.days, p.rate == null ? 'no storage rate: type it' : times ? `${times} times the 20' rate (${kind!.what})` : '', `${name('storage_per_day')}${p.text ? `, ${p.text}` : ''}`))
  }
  return { rows, notes }
}

export interface SvcLine { code: string; description: string; qty: number; rate: number | null; container_ids: string[]; note: string }
/** One invoice line per service, size and rate: quantity = number of containers (days for storage). With 20 and 40 ft boxes together each size has its own line (Sandesh, 27 Dec 2026). */
export function groupServices(rows: SvcRow[]): SvcLine[] {
  const mixed = new Set(rows.map((r) => r.size).filter(Boolean)).size > 1
  const out = new Map<string, SvcLine>()
  ;[...rows].sort((a, b) => a.size.localeCompare(b.size)).forEach((r) => {
    const k = `${r.code}|${r.label}|${mixed ? r.size : ''}|${r.rate ?? 'x'}`
    const g = out.get(k)
    if (g) { g.qty += r.qty; if (r.container_id) g.container_ids.push(r.container_id); if (r.note && !g.note) g.note = r.note }
    else out.set(k, { code: r.code, description: `${r.label}${mixed && r.size ? ` (${r.size}')` : ''}`, qty: r.qty, rate: r.rate, container_ids: r.container_id ? [r.container_id] : [], note: r.note })
  })
  const order = (c: string) => { const i = ['handling', 'weighment', 'risk_recovery', 'exam_below25', 'exam_above25', 'scan', 'fuel_congestion', 'storage_per_day'].indexOf(c); return i < 0 ? 7.5 : i }
  return [...out.values()].sort((a, b) => order(a.code) - order(b.code))
}
