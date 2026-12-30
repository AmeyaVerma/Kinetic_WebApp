import { gstStateCodeFromName, gstStateName } from '../invoiceCalc.ts'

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
/** Place of supply: the state with its GST code. A customer with a GSTIN and no state in the master gets the state of the GSTIN; with neither, Maharashtra. */
export function supplyPlace(gstin: string | null | undefined, state: string | null | undefined): string {
  const g = /^\d\d/.exec((gstin ?? '').trim())?.[0] ?? null; const s = (state ?? '').trim() || gstStateName(g) || (g ? '' : 'Maharashtra')
  const code = g ?? gstStateCodeFromName(s)
  return s ? `${s}${code && !s.includes('(') ? ` (${code})` : ''}` : code ?? ''
}
