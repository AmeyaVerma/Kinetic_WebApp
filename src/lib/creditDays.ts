import { supabase } from './supabaseClient'

/** "Net 30" -> 30, "30 days" -> 30, "Cash in advance" / "Advance 50%" -> 0. Null when the text says nothing about days. */
export function daysFromTermText(t: string | null | undefined): number | null {
  const s = (t ?? '').trim()
  if (!s) return null
  if (/advance|immediate|on receipt|cash/i.test(s)) return 0
  const m = s.match(/(\d{1,3})\s*(day|d\b)/i) ?? s.match(/net\s*(\d{1,3})/i)
  return m ? Number(m[1]) : null
}

/** #107: the credit days that set an invoice's due date. Order: the party's credit days (Credit limit box), then the customer's
 *  payment term looked up in the Payment terms master, then the term's own text ("Net 30"). Null when nothing is recorded.
 *  Every read goes through RLS; anyone who cannot read the figure simply gets null and the due date stays the invoice date. */
export async function loadCreditDays(partyId: string): Promise<number | null> {
  const [p, a] = await Promise.all([
    supabase.from('parties').select('credit_limit_days').eq('id', partyId).maybeSingle(),
    supabase.from('customer_accounts').select('payment_terms').eq('party_id', partyId).maybeSingle(),
  ])
  const own = (p.data as { credit_limit_days?: number | null } | null)?.credit_limit_days
  if (!p.error && own != null && own >= 0) return own
  const term = (a.data as { payment_terms?: string | null } | null)?.payment_terms ?? null
  if (!term) return null
  const m = await supabase.from('master_payment_terms').select('days').eq('name', term).eq('active', true).limit(1).maybeSingle()
  const d = (m.data as { days?: number | null } | null)?.days
  if (!m.error && d != null) return d
  return daysFromTermText(term)
}

/** yyyy-mm-dd plus n days, as yyyy-mm-dd (calendar days, no time zone shift). */
export function addDays(iso: string, n: number): string {
  const [y, mo, d] = iso.slice(0, 10).split('-').map(Number)
  const t = new Date(Date.UTC(y, mo - 1, d + n))
  return t.toISOString().slice(0, 10)
}
