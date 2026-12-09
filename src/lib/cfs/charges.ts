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
