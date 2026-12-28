/** A time as people type it, as HH:MM on the 24 hour clock: 14:30, 1430, 14.30, 9, 930, 2:30 pm. '' for nothing typed, null when it is not a time. */
export function readClock(text: string): string | '' | null {
  const t = text.trim().toLowerCase()
  if (!t) return ''
  const m = /^(\d{1,2})(?:\s*[:.h ]\s*(\d{2})|(\d{2}))?\s*(?:hrs?|h)?\s*([ap])?\.?m?\.?$/.exec(t)
  if (!m) return null
  let h = Number(m[1]); const min = Number(m[2] ?? m[3] ?? 0)
  if (m[4]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[4] === 'p' ? 12 : 0) }
  return h > 23 || min > 59 ? null : `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}
