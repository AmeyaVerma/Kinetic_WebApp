/**
 * What a CFS charges Fedrex (Sandesh, 27 Dec 2026: "kindly use this tariff for purchase invoices for MSWC CFS") and the check of a vendor's bill against it. Pure, so it can be tested.
 * Ground rent: free days by the kind of box, then day slabs; reefer, ODC, open top, flat rack and hazardous boxes pay a multiple. No customs examination charge on an RMS box. Weighment is inside
 * the transport rate. Transport of anything but a general dry box goes by the CFS's own printed tariff, so it is not checked here.
 */
export interface BuyTariff { id: string; partner_code: string; vendor_id: string | null; version: number; start_date: string; status: 'active' | 'old'; free_days: number; free_days_special: number; special_multiplier: number; slab_from: 'after_free' | 'day_one'; notes: string | null; created_by_name?: string | null; created_at?: string }
export interface BuyRate { id?: string; tariff_id?: string; kind: 'charge' | 'ground' | 'empty'; charge_code: string | null; label: string; unit: 'container' | 'ton' | 'day'; day_from: number | null; day_to: number | null; rate20: number | null; rate40: number | null; sort?: number
  /** only for this kind of job order, or only for a weight slab: above ton_from, up to and with ton_to (DRT, 28 Dec 2026) */
  jo_type?: string | null; ton_from?: number | null; ton_to?: number | null }
export interface BuyBox { id: string; container_no: string; size: string | null; cargo: string | null; rms: boolean; below25: boolean; above25: boolean; scan_type: 'NA' | 'D' | 'M'; weight: number | null; delivery_type: 'loaded' | 'destuff' | null; cfs_in_date: string | null; cfs_out_date: string | null; jo_type?: string | null }
export interface CheckLine { charge_code: string | null; description: string; container_id: string | null; qty: number; rate: number }

const r2 = (n: number) => Math.round(n * 100) / 100
export const feet = (size: string | null | undefined): '20' | '40' => (/^4/.test(size ?? '') ? '40' : '20')
const special = (b: Pick<BuyBox, 'size' | 'cargo'>) => /^(reefer|odc)$/i.test(b.cargo ?? '') || /(RF|RE|OT|FR)$/i.test(b.size ?? '')
const haz = (b: Pick<BuyBox, 'cargo'>) => /^haz/i.test(b.cargo ?? '')
const generalDry = (b: Pick<BuyBox, 'size' | 'cargo'>) => /^(general)?$/i.test(b.cargo ?? '') && !/(RF|RE|OT|FR|TK)$/i.test(b.size ?? '')
const rateOf = (r: BuyRate | undefined, ft: '20' | '40') => (r ? (ft === '40' ? r.rate40 : r.rate20) : null)
const dayNo = (d: string) => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000)

/** The version running on the bill's day; for an older bill the first version there is. */
export function buyTariffOn(all: BuyTariff[], vendorId: string | null | undefined, date: string): BuyTariff | null {
  const mine = all.filter((t) => vendorId && t.vendor_id === vendorId).sort((a, b) => b.start_date.localeCompare(a.start_date) || b.version - a.version)
  return mine.find((t) => t.start_date <= date) ?? mine[mine.length - 1] ?? null
}

export interface Rent { days: number; free: number; parts: { days: number; rate: number }[]; total: number }
/** Ground rent of a loaded box up to its day out (or `upto`, the bill's day). The day of CFS IN is day 1. */
export function groundRent(t: BuyTariff, rates: BuyRate[], b: Pick<BuyBox, 'size' | 'cargo' | 'cfs_in_date' | 'cfs_out_date'>, upto: string): Rent | null {
  if (!b.cfs_in_date) return null
  const end = b.cfs_out_date && b.cfs_out_date.slice(0, 10) < upto ? b.cfs_out_date.slice(0, 10) : upto
  const days = Math.max(0, dayNo(end) - dayNo(b.cfs_in_date) + 1); const free = special(b) ? t.free_days_special : t.free_days
  const times = special(b) || haz(b) ? Number(t.special_multiplier) : 1
  const slabs = rates.filter((r) => r.kind === 'ground').sort((x, y) => x.day_from! - y.day_from!)
  const shift = t.slab_from === 'after_free' ? free : 0
  const parts = slabs.flatMap((s) => { const n = Math.min(days, (s.day_to ?? Infinity) + shift) - Math.max(free, s.day_from! - 1 + shift); const rate = rateOf(s, feet(b.size)); return n > 0 && rate != null ? [{ days: n, rate: rate * times }] : [] })
  return { days, free, parts, total: r2(parts.reduce((a, p) => a + p.days * p.rate, 0)) }
}

export interface BuyLine { charge_code: string; label: string; container_id: string; qty: number; rate: number; note: string }
const chargesFor = (rates: BuyRate[], code: string) => rates.filter((r) => r.kind === 'charge' && r.charge_code === code)
const chargeFor = (rates: BuyRate[], code: string) => chargesFor(rates, code)[0]
const banded = (r: BuyRate) => r.ton_from != null || r.ton_to != null
const tons = (b: Pick<BuyBox, 'weight'>) => (b.weight ? b.weight / 1000 : null)
/** The rate of one charge for one box: by its size, the kind of job order and, where the charge goes by weight, its slab. `why`: what stops it. */
function boxRate(rates: BuyRate[], code: string, b: BuyBox): { rate: number | null; why: string } {
  const all = chargesFor(rates, code); const kind = all.filter((r) => !r.jo_type || r.jo_type === b.jo_type)
  if (!kind.length) return { rate: null, why: b.jo_type ? `These rates have none for ${b.jo_type === 'Enbloc' ? 'an En-Block' : `a ${b.jo_type}`} job order.` : 'The job order has no type (DPD, Non-DPD).' }
  const sized = kind.filter((r) => rateOf(r, feet(b.size)) != null)
  if (!sized.length) return { rate: null, why: 'No rate typed for this size.' }
  const w = tons(b); if (sized.some(banded) && w == null) return { rate: null, why: 'No weight on the box, so its weight slab is not known.' }
  const r = sized.find((x) => !banded(x) || (w! > (x.ton_from ?? 0) && w! <= (x.ton_to ?? Infinity)))
  return r ? { rate: rateOf(r, feet(b.size)), why: '' } : { rate: null, why: 'No weight slab for this box.' }
}
/** What the CFS should bill for these boxes: transport, examination, scanning, destuffing by weight, ground rent. Lifts and empty transport depend on what was done, so they are not guessed. */
export function expectedLines(t: BuyTariff, rates: BuyRate[], boxes: BuyBox[], jo: { delivery_type: 'loaded' | 'destuff' | null }, upto: string): { lines: BuyLine[]; notes: string[] } {
  const lines: BuyLine[] = []; const notes: string[] = []
  for (const b of boxes) {
    const put = (code: string, qty = 1) => { const r = chargeFor(rates, code); if (!r) return; const { rate: v, why } = boxRate(rates, code, b); if (v == null) { if (r.jo_type) notes.push(`${b.container_no}: ${r.label}. ${why}`) } else lines.push({ charge_code: code, label: r.label, container_id: b.id, qty, rate: v, note: '' }) }
    if (generalDry(b)) put('handling'); else notes.push(`${b.container_no} (${[b.size, b.cargo].filter(Boolean).join(', ')}): transport goes by the CFS’s printed tariff, type it.`)
    if (!b.rms && b.above25) put('exam_above25'); else if (!b.rms && b.below25) put('exam_below25')
    if (b.scan_type !== 'NA') put('scan')
    if ((b.delivery_type ?? jo.delivery_type) === 'destuff' && chargeFor(rates, 'buy_destuffing')) { if (b.weight) put('buy_destuffing', r2(b.weight / 1000)); else notes.push(`${b.container_no}: no weight, so destuffing per ton is not worked out.`) }
    groundRent(t, rates, b, upto)?.parts.forEach((p) => lines.push({ charge_code: 'storage_per_day', label: 'Ground rent', container_id: b.id, qty: p.days, rate: p.rate, note: '' }))
  }
  if (chargeFor(rates, 'buy_rail_in')) notes.push('Rail freight or port transport is not filled in: it depends on how the box came. Add it from the bill.')
  if (!chargeFor(rates, 'scan') && chargeFor(rates, 'buy_scan_rail_d1') && boxes.some((b) => b.scan_type !== 'NA')) notes.push('Scanning is not filled in: pick the rail D1 or D2 charge as on the bill.')
  if (!hasGround(rates)) notes.push('These rates have no ground rent: add it from the bill.')
  return { lines, notes }
}
const hasGround = (rates: BuyRate[]) => rates.some((r) => r.kind === 'ground' && (r.rate20 != null || r.rate40 != null))

export interface CheckRow { label: string; billed: number; tariff: number | null; over: number; note: string }
/**
 * The bill beside the rates, one row per charge. A unit charge is right when its rate is the tariff's for that box (or, with no box named, for a size on the job order); a line for several boxes at once is right
 * when its amount is not above what those boxes should cost. `over` is how much more than the tariff is billed; 0 when right or when it cannot be said.
 */
export function checkBill(t: BuyTariff, rates: BuyRate[], lines: CheckLine[], boxes: BuyBox[] | null, billDate: string): CheckRow[] {
  const groups = new Map<string, CheckLine[]>()
  lines.filter((l) => l.qty * l.rate > 0).forEach((l) => { const k = l.charge_code || `?${l.description}`; groups.set(k, [...(groups.get(k) ?? []), l]) })
  const amount = (ls: CheckLine[]) => r2(ls.reduce((s, l) => s + l.qty * l.rate, 0))
  const box = (id: string | null) => boxes?.find((b) => b.id === id)
  return [...groups].map(([code, ls]) => {
    const billed = amount(ls); const label = ls[0].description
    const no = (note: string): CheckRow => ({ label, billed, tariff: null, over: 0, note })
    if (code === 'weighment') return /weighment/i.test(chargeFor(rates, 'handling')?.label ?? '') ? { label, billed, tariff: 0, over: billed, note: 'Weighment is inside the transport rate.' } : no('Not in these rates.')
    if (code === 'storage_per_day') {
      if (!hasGround(rates)) return no('No ground rent in these rates.')
      if (!boxes?.length) return no('Pick the job order to check ground rent.')
      const named = [...new Set(ls.map((l) => l.container_id).filter(Boolean))]; const which = named.length && ls.every((l) => l.container_id) ? boxes.filter((b) => named.includes(b.id)) : boxes
      const rents = which.map((b) => ({ b, r: groundRent(t, rates, b, billDate) })); const out = rents.filter((x) => !x.r)
      if (out.length) return no(`No CFS IN date for ${out.map((x) => x.b.container_no).join(', ')}.`)
      const should = r2(rents.reduce((s, x) => s + x.r!.total, 0))
      return { label, billed, tariff: should, over: Math.max(0, r2(billed - should)), note: rents.map(({ b, r }) => `${b.container_no}: ${r!.days} days, ${r!.free} free${r!.parts.length ? `, ${r!.parts.map((p) => `${p.days} x ${p.rate}`).join(' + ')}` : ''}`).join('; ') }
    }
    const r = chargeFor(rates, code)
    if (!r) return no(code.startsWith('?') ? 'Pick the charge from the master to check it.' : code === 'buy_empty_rent' ? emptyNote(rates) : 'Not in these rates.')
    if (chargesFor(rates, code).every((x) => x.rate20 == null && x.rate40 == null)) return no('No rate typed.')
    let should = 0; let unknown = ''; const notes: string[] = []
    for (const l of ls) {
      const b = box(l.container_id); const near = b ? [b] : boxes ?? []
      if (code === 'handling' && near.some((x) => !generalDry(x))) { unknown = 'Not a general dry box: the CFS’s printed tariff counts.'; break }
      if (/^exam_/.test(code) && near.length > 0 && near.every((x) => x.rms)) { notes.push('No examination charge on an RMS box.'); continue }
      const by = near.map((x) => boxRate(rates, code, x)); const missing = by.find((x) => x.rate == null)
      const allowed = (near.length ? by.map((x) => x.rate) : chargesFor(rates, code).flatMap((x) => [x.rate20, x.rate40])).filter((x): x is number => x != null)
      if (!allowed.length || (missing && chargesFor(rates, code).some((x) => banded(x) || x.jo_type))) { unknown = missing?.why ?? 'No rate typed for this size.'; break }
      if (chargesFor(rates, code).some(banded) && near.length) notes.push(near.map((x) => `${x.container_no}: ${r2(tons(x)!)} t of cargo`).join('; '))
      const amt = l.qty * l.rate; const top = Math.max(...allowed)
      if (l.rate <= top + 0.01) { should += allowed.some((a) => Math.abs(a - l.rate) < 0.01) ? amt : l.qty * top; continue }
      // above any single rate: perhaps one line for several boxes, or a weight charge written as one sum
      const whole = r.unit === 'ton' ? near.reduce((s, x) => s + ((x.weight ?? 0) / 1000) * (rateOf(r, feet(x.size)) ?? 0), 0) : l.qty === 1 && !b ? by.reduce((s, x) => s + (x.rate ?? 0), 0) : 0
      should += whole > 0 && l.qty === 1 ? Math.max(whole, 0) : l.qty * top
      if (r.unit === 'ton' && l.qty === 1 && near.some((x) => !x.weight)) { unknown = 'No weight on the box, so the charge per ton cannot be checked.'; break }
    }
    if (unknown) return no(unknown)
    // more of them billed than there are boxes on the job order
    const count = ls.reduce((s, l) => s + l.qty, 0)
    if (boxes?.length && ['handling', 'exam_below25', 'exam_above25', 'scan', 'buy_rail_in', 'buy_rail_out'].includes(code) && count > boxes.length && should > 0) { should = (should * boxes.length) / count; notes.push(`${count} billed, ${boxes.length} on the job order.`) }
    should = r2(should)
    return { label, billed, tariff: should, over: billed - should > 0.5 ? r2(billed - should) : 0, note: notes[0] ?? (r.unit === 'ton' ? 'Per ton' : '') }
  })
}
const emptyNote = (rates: BuyRate[]) => { const e = rates.filter((r) => r.kind === 'empty').sort((a, b) => a.day_from! - b.day_from!); return e.length ? `Empty box per day: ${e.map((r) => `${slabName(r)} ${r.rate20 ?? '-'} / ${r.rate40 ?? '-'}`).join(', ')} (20' / 40').` : 'Not in these rates.' }
export const slabName = (r: Pick<BuyRate, 'day_from' | 'day_to'>) => (r.day_to == null ? `day ${r.day_from} onwards` : r.day_from === r.day_to ? `day ${r.day_from}` : `days ${r.day_from} to ${r.day_to}`)

/** A rate's name with the kind of job order, the weight slab or the days it is for. The label is stored with "20 ft" and shown as 20'. */
export const rateName = (r: BuyRate) => (r.kind !== 'charge' ? `${r.label}, ${slabName(r)}` : [r.label, r.jo_type === 'Enbloc' ? 'En-Block' : r.jo_type, banded(r) ? (r.ton_to == null ? `above ${r.ton_from} t` : r.ton_from ? `above ${r.ton_from} to ${r.ton_to} t` : `up to ${r.ton_to} t`) : ''].filter(Boolean).join(', ').replace(/\b(20|40) ft\b/g, "$1'"))
/** Rail slabs are per size: the one a slab is for, or null when a rate is for both. */
export const sizeOf = (r: BuyRate): '20' | '40' | null => (!banded(r) ? null : (/, (20|40) ft$/.exec(r.label)?.[1] as '20' | '40' | undefined) ?? (r.rate20 != null && r.rate40 == null ? '20' : r.rate40 != null && r.rate20 == null ? '40' : null))

/** An empty sheet for a CFS that has no rates yet, in the order of its own paper. DRT: handling by kind of job order, rail freight by weight; its sheet has no ground rent. */
export const blankRates = (cfs = 'MSWC'): BuyRate[] => {
  const c = (charge_code: string, label: string, unit: BuyRate['unit'] = 'container'): BuyRate => ({ kind: 'charge', charge_code, label, unit, day_from: null, day_to: null, rate20: null, rate40: null })
  const s = (kind: 'ground' | 'empty', a: number, b: number | null): BuyRate => ({ kind, charge_code: null, label: kind === 'ground' ? 'Ground rent, loaded' : 'Ground rent, empty after destuffing', unit: 'day', day_from: a, day_to: b, rate20: null, rate40: null })
  if (cfs === 'DRT') return [{ ...c('handling', 'Handling'), jo_type: 'DPD' }, { ...c('handling', 'Handling'), jo_type: 'Non-DPD' }, c('buy_port_tpt', 'Transport from the port, without scanning'), c('buy_port_tpt_scan', 'Transport from the port, with scanning'),
    ...(['buy_rail_in', 'buy_rail_out'] as const).flatMap((code) => ([['20 ft', null, 10], ['20 ft', 10, 20], ['20 ft', 20, 26], ['20 ft', 26, 31], ['20 ft', 31, null], ['40 ft', null, 20], ['40 ft', 20, null]] as [string, number | null, number | null][])
      .map(([ft, ton_from, ton_to]) => ({ ...c(code, `Rail freight, ${code === 'buy_rail_in' ? 'JNPT to D Node' : 'D Node to JNPT'}, ${ft}`), ton_from, ton_to }))),
    c('buy_scan_rail_d1', 'Scanning, arrived by rail, D1'), c('buy_scan_rail_d2', 'Scanning, arrived by rail, D2'), c('buy_seal_cut', 'Seal cutting'), c('buy_rework_below50', 'Reworking below 50%'), c('buy_rework_above50', 'Reworking above 50%')]
  return [c('handling', 'Transport of loaded box from port to CFS, weighment, stacking and loading (general dry)'), c('buy_destuffing', 'Destuffing', 'ton'), c('exam_below25', 'Customs examination up to 25%'), c('exam_above25', 'Customs examination above 25%'), c('scan', 'Scanning'),
    c('buy_empty_lift', 'Empty lift on / off'), c('buy_loaded_lift', 'Loaded lift on / off'), c('buy_empty_tpt_10', 'Empty transport up to 10 km'), c('buy_empty_tpt_25', 'Empty transport above 10 to 25 km'), c('buy_ceiling', 'Sling charges, lift on / lift off'),
    ...([[1, 3], [4, 6], [7, 9], [10, 12], [13, 15], [16, 20], [21, 30], [31, 60], [61, null]] as [number, number | null][]).map(([a, b]) => s('ground', a, b)), s('empty', 1, 1), s('empty', 2, 10), s('empty', 11, null)]
}
