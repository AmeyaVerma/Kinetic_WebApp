/**
 * 172: Local or Overseas, worked out from the country and the GSTIN instead of being picked by hand.
 * A party with a GSTIN is registered in India, so it is Local. Otherwise a country other than India makes it Overseas,
 * and India or a blank country makes it Local (a blank country is read as India when invoicing). A Control account
 * is never changed. SQL 0896 applies the same rule in the database, so imports and every other path agree.
 */
export type AutoPartyType = 'Local' | 'Overseas'

const INDIA = /^\s*(india|bharat|in|ind)\s*$/i

export function autoPartyType(country: string | null | undefined, gstin: string | null | undefined): AutoPartyType {
  if ((gstin ?? '').trim()) return 'Local'
  const c = (country ?? '').trim()
  if (!c || INDIA.test(c)) return 'Local'
  return 'Overseas'
}

/** The type to save: Control stays Control, anything else follows the country and GSTIN. */
export function partyTypeFor(current: string | null | undefined, country: string | null | undefined, gstin: string | null | undefined): string {
  return current === 'Control' ? 'Control' : autoPartyType(country, gstin)
}

/** One line saying why, for the read-only Type box. */
export function partyTypeReason(country: string | null | undefined, gstin: string | null | undefined): string {
  if ((gstin ?? '').trim()) return 'Local because it has a GSTIN'
  const c = (country ?? '').trim()
  if (!c) return 'Local until a foreign country is entered'
  return INDIA.test(c) ? 'Local because the country is India' : `Overseas because the country is ${c}`
}

/**
 * 173: a party name that looks like it carries the address (a PIN code, a line break, or several comma-separated parts
 * such as "ABC Pvt Ltd, Plot 12, MIDC, Pune 411001"). Returns the problem, or null when the name looks fine.
 */
export function nameHasAddress(name: string): string | null {
  const n = name.trim()
  if (!n) return null
  if (/[\r\n]/.test(n)) return 'Keep the name on one line; put the address in the address box.'
  if (/\b\d{6}\b/.test(n)) return 'The name seems to include a PIN code. Put the address in the address box and keep only the company name here.'
  if ((n.match(/,/g) ?? []).length >= 2) return 'The name seems to include the address (several parts separated by commas). Keep only the company name here.'
  if (/\b(plot|road|rd\.|street|st\.|floor|building|bldg|sector|nagar|marg|lane|near|opp\.?|tal\.|dist\.)\b/i.test(n) && n.includes(',')) return 'The name seems to include part of the address. Keep only the company name here.'
  if (n.length > 120) return 'The name is very long. Keep only the company name here and put the address in the address box.'
  return null
}
