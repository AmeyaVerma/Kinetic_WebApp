/** GST of a Fedrex sales invoice (Siddharth, 30 Dec 2026: outside Maharashtra is only IGST). The GSTIN says the state; without one, the customer's own state does. */
export type GstPlace = 'maharashtra' | 'outside' | 'unknown'
export function gstPlace(gstin: string | null | undefined, state: string | null | undefined): GstPlace {
  const g = (gstin ?? '').trim().slice(0, 2)
  if (/^\d\d$/.test(g)) return g === '27' ? 'maharashtra' : 'outside'
  const s = (state ?? '').trim()
  if (!s) return 'unknown'
  return /^(maharashtra|maharastra|mh)\b|^27$|\(27\)/i.test(s) ? 'maharashtra' : 'outside'
}
/** Without a GSTIN and a state it stays CGST + SGST, and the page says that the state is missing. */
export const gstModeFor = (gstin: string | null | undefined, state: string | null | undefined): 'intra' | 'inter' => (gstPlace(gstin, state) === 'outside' ? 'inter' : 'intra')
