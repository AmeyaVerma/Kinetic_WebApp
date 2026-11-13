/**
 * What is wrong with a GSTIN, or null when it is fine (blank is allowed).
 * Mirrors gstin_problem() in migration 0131, which enforces the same rule in
 * the database: 15 characters, a valid 2-digit state code, the 10-character
 * PAN inside, and when a PAN is also given it must match that inner PAN.
 */
export function gstinProblem(gstin: string, pan?: string | null): string | null {
  const g = gstin.trim().toUpperCase()
  if (!g) return null
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) {
    return 'GSTIN must be 15 characters: 2-digit state code, the 10-character PAN, then 3 more (for example 27AABCK1234F1Z5).'
  }
  const state = Number(g.slice(0, 2))
  if ((state < 1 || state > 38) && state !== 97 && state !== 99) return 'The first two digits of the GSTIN are not a valid state code.'
  if (pan?.trim() && g.slice(2, 12) !== pan.trim().toUpperCase()) return 'The PAN inside the GSTIN does not match the PAN on this record.'
  return null
}
