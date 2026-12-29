/**
 * Profit colour (Ameya, 17 Dec 2026): every profit, GP or margin figure an Admin sees is green when it is above 0,
 * and red when it is 0 or below (a loss). A blank figure (no rate, not worked out yet) gets no colour.
 * RKS and Kinetic since 29 Dec (Siddharth): blue from 0 up, red only below 0 (the amt-profit-* rules in index.css).
 * Use this one helper everywhere so the rule stays the same on every screen. Staff never see profit at all (SQL 1240).
 */
export const profitTone = (value: number | string | null | undefined): string => {
  if (value === null || value === undefined || value === '') return ''
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return ''
  return `${n > 0 ? 'text-success' : 'text-danger'} amt-profit ${n < 0 ? 'amt-profit-loss' : 'amt-profit-up'}`
}

/** Colour for a chart bar or dot: the same rule as profitTone, as a CSS colour. */
export const profitColor = (value: number | null | undefined): string =>
  value !== null && value !== undefined && Number.isFinite(value) && value > 0 ? 'var(--amt-in, var(--success))' : 'var(--amt-out, var(--danger))'
