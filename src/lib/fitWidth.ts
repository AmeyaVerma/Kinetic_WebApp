import type { CSSProperties } from 'react'

/**
 * Width for a number box that grows with what is typed, so big figures
 * (crores with decimals) are never cut off. `minCh` keeps small values
 * from making the box tiny; `extraRem` leaves room for padding and the
 * browser's up/down arrows. Pair it with a scrolling table wrapper.
 */
export function fitWidth(value: unknown, minCh = 6, maxCh = 24, extraRem = 2.5): CSSProperties {
  const len = value == null || value === '' ? 0 : String(value).length
  const ch = Math.min(maxCh, Math.max(minCh, len + 1))
  return { width: `calc(${ch}ch + ${extraRem}rem)`, maxWidth: 'none' }
}
