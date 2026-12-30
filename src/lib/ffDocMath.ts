import type { CanContainer } from './pdf/templates/RksDocuments'

/** Pure helpers for the RKS documents (no database): kept apart so the PDF sample renderer can use them on its own. */
export const num = (v: string | number | null | undefined) => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(n) ? n : 0 }
export const fmt3 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })

export function totalsOf(cs: CanContainer[]) {
  const unit = (cs.find((c) => /[A-Za-z]/.test(c.packages))?.packages.match(/[A-Za-z]+/)?.[0]) ?? ''
  const pk = cs.reduce((a, c) => a + num(c.packages), 0)
  // no weight on any container: the total stays blank, never 0.000
  const kg = (of: (c: CanContainer) => string) => (cs.some((c) => num(of(c)) > 0) ? fmt3(cs.reduce((a, c) => a + num(of(c)), 0)) : '')
  return {
    count: `Total: ${cs.length} container${cs.length === 1 ? '' : 's'}`,
    packages: pk ? `${pk.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}` : '',
    gross: kg((c) => c.gross),
    net: kg((c) => c.net),
  }
}

const UNITS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
/** "Seventy Five" -> "Seventy-Five" (compound numbers 21 to 99 are hyphenated, as in the approved Freight Certificate). */
export const hyphenateWords = (s: string) => s.replace(new RegExp(`\\b(Twenty|Thirty|Forty|Fifty|Sixty|Seventy|Eighty|Ninety) (${UNITS.join('|')})\\b`, 'g'), '$1-$2')
/** The Freight Certificate prints the currency first: "US Dollars Thirteen Thousand Nine Hundred Seventy-Five Only". */
export function certificateWords(inWords: string): string {
  const m = inWords.match(/^(.*?) (US Dollars|Rupees|[A-Z]{3}) ?(and .*)? ?Only$/)
  if (!m) return hyphenateWords(inWords)
  return hyphenateWords(`${m[2]} ${m[1]}${m[3] ? ' ' + m[3].trim() : ''} Only`)
}

/** ISO 6346 container number check: 4 letters (owner + U/J/Z), 6 digits, 1 check digit. Returns null when fine, else the problem. */
export function containerNumberProblem(raw: string): string | null {
  const no = raw.trim().toUpperCase()
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(no)) return 'A container number is 4 letters (the last U, J or Z) and 7 digits, e.g. CSQU3054383.'
  // letter values skip multiples of 11 (A=10, B=12, C=13 ... )
  const letters: Record<string, number> = {}
  let n = 10
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') { if (n % 11 === 0) n++; letters[ch] = n++ }
  let sum = 0
  for (let i = 0; i < 10; i++) { const ch = no[i]; const v = /\d/.test(ch) ? Number(ch) : letters[ch]; sum += v * 2 ** i }
  const check = (sum % 11) % 10
  return check === Number(no[10]) ? null : `The check digit should be ${check} (ISO 6346). Check the number.`
}

/** "20GP" -> "20' GP", as the certificate prints it */
export const boxSize = (s: string | null | undefined) => String(s ?? '').trim().replace(/^(\d{2})\s*(?:ft|')?\s*([A-Za-z]*)$/i, (_, n: string, t: string) => `${n}'${t ? ` ${t.toUpperCase()}` : ''}`)
/** Container grid heading: "13 × 20' GP", or a mixed list such as "10 × 20' GP, 3 × 40' HC". */
export function containersHeading(cs: { size: string }[]): string {
  const counts = new Map<string, number>()
  for (const c of cs) { const k = c.size.trim() || 'container'; counts.set(k, (counts.get(k) ?? 0) + 1) }
  return Array.from(counts).map(([k, n]) => `${n} × ${k}`).join(', ')
}

/** The freight certificate's words: the rate per container, when all its lines have one rate; else none. */
export function rateWords(freight: { rate: string }[], inWords: (n: number, cur: string) => string): string {
  const rates = new Set(freight.map((r) => Number(r.rate.replace(/,/g, ''))))
  const [one] = rates
  return rates.size === 1 && one > 0 ? certificateWords(inWords(one, 'USD')).replace(/ Only$/, ' per container') : ''
}
