/** Kinetic: a check that could not be made is said, never taken for a clean one (it was silent on every NVOCC booking until SQL 3524) */
export const CHECK_FAILED = 'Check not made'

/**
 * Must the sender write why a proforma is right although this was found? The same rule as rks_invoice_approval_send (SQL 3314, 3756), so the page draws the box whenever the database asks for it.
 * A remark about local charges is for the eye only; a rate under the agreed one has its own reason (SQL 3602), and only while that is missing is one asked for here.
 */
export const asksReason = (f: { topic: string; text: string }): boolean =>
  f.topic !== 'Zoho' && f.topic !== CHECK_FAILED && (f.topic !== 'Local charges' || /No reason is written\.$/.test(f.text))
