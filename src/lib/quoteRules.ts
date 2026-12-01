/**
 * Quotation rules (I1), pure so the screen and the unit test share them.
 * Default validity by lane: Turkey 14 days, Italy 21 days, judged by the origin. Any other origin gets no default
 * and the person types the date; the date can always be changed.
 */
const TURKEY = ['turkey', 'turkiye', 'türkiye', 'istanbul', 'mersin', 'izmir', 'ambarli', 'ambarlı', 'aliaga', 'aliağa', 'iskenderun', 'gemlik', 'derince', 'kocaeli', 'mersin']
const ITALY = ['italy', 'italia', 'genoa', 'genova', 'la spezia', 'livorno', 'leghorn', 'trieste', 'venice', 'venezia', 'naples', 'napoli', 'salerno', 'gioia tauro', 'ravenna', 'ancona', 'civitavecchia', 'taranto']

export function defaultValidityDays(origin: string | null | undefined): number | null {
  const o = String(origin ?? '').toLowerCase()
  if (!o.trim()) return null
  if (TURKEY.some((k) => o.includes(k))) return 14
  if (ITALY.some((k) => o.includes(k))) return 21
  return null
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** the default valid-till date for a quote made today, or null when the origin has no default */
export function defaultValidTill(origin: string | null | undefined, todayIso: string): string | null {
  const n = defaultValidityDays(origin)
  return n === null ? null : addDaysIso(todayIso, n)
}

/** margin as the database works it: (sell - cost) / sell, in percent; null when nothing is sold */
export function marginPct(sell: number, cost: number): number | null {
  return sell > 0 ? Math.round(((sell - cost) / sell) * 10000) / 100 : null
}

/** a loss-making quote (margin below zero) must be approved before it is sent */
export const needsApproval = (sell: number, cost: number): boolean => { const m = marginPct(sell, cost); return m !== null && m < 0 }

export const QUOTE_MODES = ['Sea FCL', 'Sea LCL', 'Air', 'Road'] as const
/** bookings are Sea FCL, Sea LCL or Air, so a Road quote cannot be turned into one yet */
export const canBecomeBooking = (mode: string): boolean => mode === 'Sea FCL' || mode === 'Sea LCL' || mode === 'Air'
