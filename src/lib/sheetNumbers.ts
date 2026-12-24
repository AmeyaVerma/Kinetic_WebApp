import { isAmountHeader } from './exportRules'

/**
 * F85: which columns of a download are numbers, so Excel can add them. A column is a number when every filled cell of it reads as one and its
 * heading is not an identifier (invoice no., HBL, UTR, GSTIN ...), which must keep its exact text. Money gets two decimals, counts none.
 */
export type NumKind = 'money' | 'count' | 'plain'
const NUM = /^[-−]?(₹\s?)?\d{1,3}(,\d{2,3})*(\.\d+)?$|^[-−]?(₹\s?)?\d+(\.\d+)?$/
const ID = /\b(no\.?|nos\.?|number|ref|reference|hbl|mbl|bl|gstin|pan|phone|mobile|utr|voyage|vessel|seal|code|pin|hsn|sac|imo|awb|cheque|account)(?![a-z])|^(invoice|bill|booking|job|container)$/i
const COUNT = /\b(days?|bookings?|containers?|shipments?|invoices|bills|teus?|packages?|pkgs?|qty|quantity|count|sr)\b/i

const PAY = /payment|pending|profit|sales|freight|locals|proforma|overdue amount|to invoice/i
const isMoney = (l: string) => (isAmountHeader(l) || PAY.test(l)) && (!COUNT.test(l) || /gst|inr|₹/i.test(l))

/** The number in a cell ("3,41,476.00", "₹7,080", "-12"), or null. Never for something longer than Excel can hold exactly, nor for "007". */
export function cellNumber(v: string): number | null {
  const t = v.trim()
  if (!NUM.test(t)) return null
  const bare = t.replace('−', '-').replace(/[₹,\s]/g, '')
  if (bare.replace(/\D/g, '').length > 15 || /^-?0\d/.test(bare)) return null
  const n = Number(bare)
  return Number.isFinite(n) ? n : null
}

/** One entry per column: how its numbers show, or null for text. Bands and repeated headings are not looked at; a total alone does not make a column. */
export function numberColumns(labels: string[], rows: string[][], kinds: ('row' | 'band' | 'total' | 'head')[]): (NumKind | null)[] {
  return labels.map((label, i) => {
    const l = label.trim()
    if (ID.test(l)) return null
    const cells = rows.filter((_, k) => kinds[k] === 'row').map((r) => (r[i] ?? '').trim()).filter((v) => v && v !== '—')
    if (!cells.length || cells.some((v) => cellNumber(v) === null)) return null
    if (cells.some((v) => v.includes('₹'))) return 'money'
    if (isMoney(l)) return 'money'
    return cells.some((v) => v.includes('.')) ? (COUNT.test(l) ? 'plain' : 'money') : 'count'
  })
}
