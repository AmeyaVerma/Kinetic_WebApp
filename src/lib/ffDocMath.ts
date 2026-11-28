import type { CanContainer } from './pdf/templates/RksDocuments'

/** Pure helpers for the RKS documents (no database): kept apart so the PDF sample renderer can use them on its own. */
export const num = (v: string | number | null | undefined) => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0 }
export const fmt3 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })

export function totalsOf(cs: CanContainer[]) {
  const unit = (cs.find((c) => /[A-Za-z]/.test(c.packages))?.packages.match(/[A-Za-z]+/)?.[0]) ?? ''
  const pk = cs.reduce((a, c) => a + num(c.packages), 0)
  return {
    count: `Total: ${cs.length} container${cs.length === 1 ? '' : 's'}`,
    packages: pk ? `${pk.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}` : '',
    gross: fmt3(cs.reduce((a, c) => a + num(c.gross), 0)),
    net: fmt3(cs.reduce((a, c) => a + num(c.net), 0)),
  }
}

/** Container grid heading: "13 × 20' GP", or a mixed list such as "10 × 20' GP, 3 × 40' HC". */
export function containersHeading(cs: { size: string }[]): string {
  const counts = new Map<string, number>()
  for (const c of cs) { const k = c.size.trim() || 'container'; counts.set(k, (counts.get(k) ?? 0) + 1) }
  return Array.from(counts).map(([k, n]) => `${n} × ${k}`).join(', ')
}
