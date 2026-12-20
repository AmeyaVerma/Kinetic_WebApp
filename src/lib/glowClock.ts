import type { CSSProperties } from 'react'
/** The moving glows behind sign-in and the company picker run on one clock (a negative delay = time since the page opened), so a new
 *  screen picks them up where the last one left them instead of jumping back to the start (Siddharth, 20 Dec). */
export const glowClock = (): CSSProperties => ({ ['--sd-t' as string]: `-${(performance.now() / 1000).toFixed(2)}s` })
