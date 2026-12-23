/**
 * Festive look (Siddharth, 23 Dec: "a little christmasy till 28th, then new years-y till 1st, then back to normal"), every company.
 * Christmas to the end of 28 Dec 2026, New Year from 29 Dec 2026 to the end of 1 Jan 2027, India dates. Outside those days season() is null and
 * nothing festive is drawn, so it ends by itself. The dates are for this year only.
 */
export type Season = 'christmas' | 'newyear'
/** Siddharth, 23 Dec: New Year goes live on 29 Dec, after he approves its samples. Off until then. */
const NEW_YEAR_APPROVED = false
export function seasonFor(day: string, newYear: boolean = NEW_YEAR_APPROVED): Season | null {
  if (day >= '2026-12-23' && day <= '2026-12-28') return 'christmas'
  if (newYear && day >= '2026-12-29' && day <= '2027-01-01') return 'newyear'
  return null
}
export const season = (): Season | null => seasonFor(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()))
/** Home's date line, with the wish after it: "Wednesday, 23 Dec 2026 · Merry Christmas". */
export const withWish = (text: string): string => { const s = season(); return s ? `${text} · ${s === 'christmas' ? 'Merry Christmas' : 'Happy New Year'}` : text }
