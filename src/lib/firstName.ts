/** The name to greet someone by: the first word of their name, skipping a title such as "Capt." or "Dr."
 *  Bug list 13 Dec (retest): Rohit's Home said "Good afternoon, Capt." */
const TITLES = new Set(['capt', 'captain', 'dr', 'mr', 'mrs', 'ms', 'miss', 'mx', 'shri', 'smt', 'prof', 'col', 'maj', 'lt', 'cdr'])

export function firstName(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  const i = words.findIndex((w) => !TITLES.has(w.replace(/\.$/, '').toLowerCase()))
  return i < 0 ? (words[0] ?? '') : words[i]
}
