/**
 * F59, F104, F105, F106, F107: the plain rules about where a paper belongs and what a freight certificate takes from the sell rate.
 * No database and no imports, so tests/documents/filing.test.mjs runs them as they are.
 */

const words = (name: string) => ` ${name.toUpperCase().replace(/\.[A-Z0-9]{1,5}$/, '').replace(/[^A-Z0-9]+/g, ' ').trim()} `

/** The file's own text prints DRAFT, as "DRAFT - NON NEGOTIABLE" (a draft survey is a weighing, not a draft BL). */
export const printsDraft = (text: string | null | undefined): boolean => /\bDRAFT\b(?!\s+SURVEY)/i.test(text ?? '')
/** The file's name says draft: "H701583231_Draft.pdf", "BL-DRAFT-EBKG18814580.pdf". */
export const nameSaysDraft = (name: string): boolean => /\bDRAFTS?\b|\bDFT\b/.test(words(name))
/** The draft row of a final BL row. */
export const draftSlotOf = (slot: string): 'HBL_DRAFT' | 'MBL_DRAFT' | null => (slot === 'HBL' ? 'HBL_DRAFT' : slot === 'MBL' ? 'MBL_DRAFT' : null)
/** The name is a bank's payment advice ("83649586_ADVICE_PAYMENT_SUCCESS.pdf"), not a TDS certificate. */
export const looksLikePaymentAdvice = (name: string): boolean => {
  const w = words(name)
  return !/ TDS | FORM ?16A? | 16A /.test(w) && (/ ADVICE | REMITTANCE | NEFT | RTGS | IMPS | UTR /.test(w) || / PAYMENT /.test(w) && / SUCCESS| RECEIPT | SLIP | PROOF | CONFIRMATION /.test(w))
}

/** RKS (the same rule as SQL 3400): who may take a file off its row. Your own upload always; the papers of Accounts only Accounts; anything else the Remove right. */
export function mayTakeOff(f: { kind: string; slot: string; uploaded_by?: string | null }, who: { id?: string; admin: boolean; accounts: boolean; remove: boolean }): boolean {
  if (who.admin || (f.kind === 'upload' && !!who.id && f.uploaded_by === who.id)) return true
  return ['LINE_FREIGHT_INV', 'LINE_LOCAL_INV', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV', 'PAYMENT_PROOF', 'TDS_LETTER'].includes(f.slot) ? who.accounts : who.remove
}

export interface SellRow { container_type: string; quantity: number; currency: string; sell_rate: number }
export interface CertLine { description: string; basis: string; qty: string; currency: string; rate: string; amount: string }
const m2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** The ocean freight lines of a certificate, one for each container type. A certificate is always in USD, so a sell in another currency gives no line. */
export function freightFromSell(rows: SellRow[], route: string): CertLine[] {
  return rows.filter((r) => r.currency === 'USD' && Number(r.sell_rate) > 0 && Number(r.quantity) > 0).map((r) => {
    const size = /^\s*(\d{2})/.exec(r.container_type)?.[1]
    return {
      description: `Ocean freight, ${route}`, basis: size ? `Per ${size}' container` : 'Per container',
      qty: String(r.quantity), currency: 'USD', rate: m2(Number(r.sell_rate)), amount: m2(Number(r.sell_rate) * Number(r.quantity)),
    }
  })
}

export interface TickDates { etd?: string | null; onBoard?: string | null; doReceived?: string | null; discharged?: (string | null | undefined)[]; arrival?: string | null }
const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '')
const say = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`
/** What is odd about a step's done date against the booking's own dates; null when nothing is. Days are plain YYYY-MM-DD, already in Indian time. */
export function oddTickDate(code: string | null | undefined, doneOn: string | null | undefined, d: TickDates): string | null {
  const on = day(doneOn)
  if (!code || !on) return null
  const etd = day(d.etd)
  if ((code === 'imp_on_board' || code === 'exp_sailed') && etd && on < etd) return `Dated ${say(on)}, before the ETD of ${say(etd)}.`
  if (code === 'imp_discharged') {
    const all = (d.discharged ?? []).map(day)
    const last = all.length && all.every(Boolean) ? all.sort()[all.length - 1] : ''
    if (last && last !== on) return `Dated ${say(on)}, but the last container was discharged on ${say(last)}.`
  }
  const got = day(d.doReceived)
  if (code === 'imp_do_release_cha' && got && on < got) return `Dated ${say(on)}, before the DO was received on ${say(got)}.`
  const arr = day(d.arrival)
  if (code === 'imp_job_order' && arr && on > arr) return `Dated ${say(on)}, after the arrival on ${say(arr)}.`
  return null
}

export interface HistoryRow { at: string; who: string; what: string; before: string | null; after: string | null }
export interface DateMove { at: string; who: string; what: string; before: string; after: string; days: number }
const MOVES = new Set(['POL ETA', 'POL ETD', 'POD ETA'])
/** The vessel date changes in a booking's History, with the days moved. A first date and a date taken off are no move; neither is the same day saved again. */
export function dateMoves(rows: HistoryRow[], dayOf: (v: string) => string = (v) => v.slice(0, 10)): DateMove[] {
  return rows.flatMap((r) => {
    if (!MOVES.has(r.what) || !r.before || !r.after) return []
    const before = dayOf(r.before); const after = dayOf(r.after)
    const days = Math.round((Date.parse(after) - Date.parse(before)) / 86400000)
    return Number.isFinite(days) && days !== 0 ? [{ at: r.at, who: r.who, what: r.what, before, after, days }] : []
  })
}
