/**
 * How a printed term is written in Settings (17 Dec, for RKS's own terms block):
 * - a term that starts with "○ " is a sub-point of the numbered term above it: it prints with the ○ and takes no number;
 * - text between ** and ** prints in bold.
 * Every other term is numbered 1, 2, 3 … in order. The words are printed exactly as typed.
 */
export interface TermLine { num: string | null; sub: boolean; parts: { t: string; bold: boolean }[]; plain: string }

export const SUB_MARK = '○'

export function termLines(terms: string[]): TermLine[] {
  let n = 0
  return terms.map((raw) => {
    const sub = raw.startsWith(`${SUB_MARK} `) || raw === SUB_MARK
    const body = sub ? raw.slice(SUB_MARK.length).replace(/^ /, '') : raw
    const parts = body.split('**').map((t, i) => ({ t, bold: i % 2 === 1 })).filter((p) => p.t !== '')
    if (!sub) n += 1
    return { num: sub ? null : `${n}.`, sub, parts, plain: parts.map((p) => p.t).join('') }
  })
}

/** Puts the Settings values into a term's {placeholders} ({company}, {gstin}, {bank_account} …). An unknown name is left as typed. */
export function fillTerm(t: string, v: Record<string, string | null | undefined>): string {
  return t.replace(/\{([a-z_]+)\}/g, (m, k: string) => (k in v ? v[k] ?? '' : m))
}
