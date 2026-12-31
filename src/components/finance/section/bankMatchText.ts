/** Words and shapes for bank matching (SQL 2010). Kept apart from the screens so tests/finance/bank-match.test.mjs can check them. */
export interface BankLink {
  id: string; kind: 'receipt' | 'booking' | 'bill' | /** SQL 4073 */ 'deposit' | 'deposit_back'; amount: number; booking_id: string | null; booking_ref: string | null
  /** a number without a booking_id is an NVOCC booking (SQL 3663) */
  invoice_id: string | null; receipt_id: string | null; bill_source: 'erp' | 'zoho' | null; bill_ref: string | null
  doc_no: string | null; party: string | null; note: string | null; by: string | null; at: string
  /** put on a payment that was recorded earlier (SQL 3666): taking it off leaves the payment */
  paid_before?: boolean
}
export interface BankSuggestion {
  kind: 'invoice' | 'bill'; invoice_id: string | null; bill_source: 'erp' | 'zoho' | null; bill_ref: string | null; doc_no: string; party: string | null
  booking_id: string | null; booking_ref: string | null; open: number; amount: number; score: number; confidence: 'High' | 'Medium' | 'Low'; reasons: string
}
export interface LineMatch { left: number; links: BankLink[]; suggestions: BankSuggestion[] }

/** Where a match's booking opens: a freight job by its number, an NVOCC booking (no freight id, SQL 3663) on its own page. */
export const bookingPath = (l: { booking_id: string | null; booking_ref: string | null }) => (l.booking_ref ? `/${l.booking_id ? 'freight' : 'nvocc'}/${encodeURIComponent(l.booking_ref)}` : '')

export const round2 = (v: number) => Math.round((Number(v) || 0) * 100) / 100

/** What one link is, in a few words: "Payment on RKS2627058", "Zoho bill 551 on RKSF2627000018", "Booking RKSF2627000018". */
export function linkLabel(l: Pick<BankLink, 'kind' | 'doc_no' | 'booking_ref' | 'bill_source'>): string {
  if (l.kind === 'deposit') return `Security deposit ${l.doc_no ?? ''}`.trim()
  if (l.kind === 'deposit_back') return `Given back, security deposit ${l.doc_no ?? ''}`.trim()
  if (l.kind === 'receipt') return `Payment on ${l.doc_no ?? 'an invoice'}`
  if (l.kind === 'bill') return `${l.bill_source === 'zoho' ? 'Zoho bill' : 'Bill'} ${l.doc_no ?? ''}`.trim() + (l.booking_ref ? ` on ${l.booking_ref}` : '')
  return `Booking ${l.booking_ref ?? ''}`.trim()
}

/** The chip under a bank line. */
export function matchChip(amount: number, m: LineMatch | undefined): { tone: 'matched' | 'suggested' | 'none'; text: string; title: string } {
  const links = m?.links ?? []
  const left = m ? Number(m.left) : amount
  if (links.length > 0) {
    const first = links[0]
    const more = links.length > 1 ? ` + ${links.length - 1} more` : ''
    const rest = left > 0.005 ? ` · ${fmt(left)} not matched` : ''
    return {
      tone: 'matched',
      text: `ERP: ${linkLabel(first)}${more} · by ${first.by ?? 'someone'}${rest}`,
      title: links.map((l) => `${linkLabel(l)}: ${fmt(Number(l.amount))}, matched by ${l.by ?? 'someone'} on ${String(l.at).slice(0, 10)}`).join('\n'),
    }
  }
  const s = m?.suggestions?.[0]
  if (s) {
    return { tone: 'suggested', text: `Suggested: ${s.kind === 'invoice' ? 'invoice' : 'bill'} ${s.doc_no} · ${s.confidence}`, title: `${s.party ?? ''}: ${s.reasons}. Open to approve.` }
  }
  return { tone: 'none', text: 'Match in ERP', title: 'Match this line to an invoice, a booking or a bill' }
}

const fmt = (v: number) => '₹' + round2(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * The hover on Zoho's own tag (Matched, Categorised, ...): Ameya 19 Dec, "when we hover on matched, it should show us who it is matched with".
 * The feed does not read what Zoho matched a line to, so the hover says what the ERP matched it to and who did it, or that nothing is matched
 * in the ERP yet; clicking the line opens its panel to check, confirm, remove or match it.
 */
export function matchHover(zohoStatus: string, amount: number, m: LineMatch | undefined): string {
  const links = m?.links ?? []
  const zoho = zohoStatus === 'matched' ? 'Zoho shows this line as matched in Zoho Books.' : ''
  const erp = links.length
    ? 'In the ERP: ' + links.map((l) => `${linkLabel(l)} (${fmt(Number(l.amount))}), matched by ${l.by ?? 'someone'} on ${String(l.at).slice(0, 10)}`).join('; ') + '.'
    : m?.suggestions?.length ? `Not matched in the ERP yet. Suggested: ${m.suggestions[0].kind === 'invoice' ? 'invoice' : 'bill'} ${m.suggestions[0].doc_no} (${m.suggestions[0].confidence}).`
    : 'Not matched in the ERP yet.'
  const left = links.length && m && Number(m.left) > 0.005 ? ` ${fmt(Number(m.left))} of ${fmt(amount)} is not matched.` : ''
  return [zoho, erp + left, 'Click the line to see, confirm, remove or match it.'].filter(Boolean).join(' ')
}
