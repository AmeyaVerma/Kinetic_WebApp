/**
 * Festive look (Siddharth, 23 Dec: "a little christmasy till 28th, then new years-y till 1st, then back to normal"), every company.
 * Christmas to 2 pm on 29 Dec 2026, then nothing, India time.
 * Switched off on 31 Dec 2026 (siddharth): no New Year lights, fireworks or wish on any screen.
 * Outside those times season() is null and nothing festive is drawn, so it starts and ends by itself. The dates are for this year only.
 */
export type Season = 'christmas' | 'newyear'
/** `at` is India time as "2026-12-29T14:00". */
export function seasonFor(at: string): Season | null {
  if (at >= '2026-12-23T00:00' && at < '2026-12-29T14:00') return 'christmas'
  return null
}
/** India is UTC+5:30 all year. */
export const indiaTime = (now: number): string => new Date(now + 330 * 60_000).toISOString().slice(0, 16)
export const season = (): Season | null => seasonFor(indiaTime(Date.now()))
/** Home's date line, with the wish after it: "Wednesday, 23 Dec 2026 · Merry Christmas". */
export const withWish = (text: string): string => { const s = season(); return s ? `${text} · ${s === 'christmas' ? 'Merry Christmas' : 'Happy New Year'}` : text }
