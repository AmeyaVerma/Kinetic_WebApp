import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { Badge } from '../ui/Badge'
import { Loading } from '../ui/Loading'
import { useIsAdmin } from '../finance/shared'
import { useCompanyKind } from '../../lib/company'
import { docWord, isCredit, partyAccount } from '../../lib/partyAccount'
import { usePartyProformas } from './usePartyOwes'

interface Bk { id: string; ref: string; booking_type: string | null; lc_stage: string | null; closed: boolean; pol: string | null; pod: string | null; etd: string | null; workflow_status?: string | null }
interface Row { id: string; no: string | null; kind: string | null; date: string | null; due: string | null; currency: string; total: number | null; total_inr: number | null; status: string | null; paid_at: string | null; paid: number | null; settled?: number | null; tds?: number | null; made_here?: boolean | null }
interface View { bookings: Bk[]; statement: Row[] | null }

const num = (cur: string, n: number) => `${cur === 'USD' ? '$' : cur === 'INR' ? '₹' : `${cur} `}${Number(n).toLocaleString(cur === 'USD' ? 'en-US' : 'en-IN', { maximumFractionDigits: cur === 'USD' ? 2 : 0 })}`

/**
 * #119 (RKS): a customer's bookings and statement from one read, rks_customer_account (SQL 0893), so this tab lists the same
 * bookings as the Overview. Admin sees every sales document. Before 0893 is applied the bookings come from rks_customer_360 and
 * the statement from a direct invoices read (RLS decides what comes back).
 */
export function RksCustomerAccountTab({ partyId }: { partyId: string }) {
  const admin = useIsAdmin()
  const kl = useCompanyKind() === 'kinetic', pf = usePartyProformas(partyId)
  const [v, setV] = useState<View | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void (async () => {
      const r = await supabase.rpc('rks_customer_account', { p_party: partyId })
      if (!r.error) { if (live) setV((r.data as View | null) ?? null); return }
      const [b, i] = await Promise.all([
        supabase.rpc('rks_customer_360', { p_party: partyId }),
        supabase.from('invoices').select('id, erp_ref, invoice_no, doc_kind, invoice_date, due_date, currency, grand_total, total_inr, status, paid_at, paid_amount, is_test')
          .eq('party_id', partyId).eq('type', 'AR').is('deleted_at', null).order('invoice_date', { ascending: false }).limit(500),
      ])
      if (!live) return
      const bookings = (((b.data as { bookings?: Bk[] } | null)?.bookings) ?? []).slice().sort((x, y) => y.ref.localeCompare(x.ref))
      const rows = i.error ? null : ((i.data as Record<string, unknown>[]) ?? []).filter((x) => !x.is_test).map((x) => ({
        id: String(x.id), no: (x.erp_ref as string) ?? (x.invoice_no as string) ?? null, kind: (x.doc_kind as string) ?? null, date: (x.invoice_date as string) ?? null,
        due: (x.due_date as string) ?? null, currency: String(x.currency ?? 'INR'), total: x.grand_total as number | null, total_inr: x.total_inr as number | null,
        status: (x.status as string) ?? null, paid_at: (x.paid_at as string) ?? null, paid: x.paid_amount as number | null,
      }))
      setV({ bookings, statement: rows })
    })()
    return () => { live = false }
  }, [partyId])

  if (v === undefined) return <Loading />
  if (v === null) return <p className="text-sm text-muted">Bookings and statement are not available for this customer.</p>
  const st = v.statement
  const sums = partyAccount(st ?? [], kl)
  return (
    <div className="space-y-5" data-testid="customer-account">
      <section>
        <h4 className="mb-2 text-sm font-semibold text-text">Bookings ({v.bookings.length})</h4>
        {v.bookings.length === 0 ? <p className="text-sm text-muted">No bookings for this customer.</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
            <thead><tr className="border-b border-border text-[11px] uppercase text-muted"><th className="py-1.5">Booking</th><th>Type</th><th>Stage</th><th>Route</th><th>ETD</th></tr></thead>
            <tbody>{v.bookings.map((b) => (
              <tr key={b.id} className="border-b border-border last:border-0">
                <td className="py-1.5 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${b.ref}`}>{b.ref}</Link></td>
                <td className="text-xs">{b.booking_type ?? '—'}</td>
                <td className="text-xs">{b.workflow_status === 'Cancelled' ? <Badge tone="danger" label="Cancelled" /> : b.closed ? <Badge tone="neutral" label="Closed" /> : (b.lc_stage ?? '—')}</td>
                <td className="text-xs">{b.pol ?? '—'} → {b.pod ?? '—'}</td>
                <td className="text-xs">{b.etd ? fmtDate(b.etd) : '—'}</td>
              </tr>))}</tbody></table></div>
        )}
      </section>
      <section>
        <h4 className="mb-2 text-sm font-semibold text-text">Statement of account{admin && <span className="ml-1 text-[11px] font-normal text-muted">every sales document</span>}</h4>
        {st === null ? <p className="text-sm text-muted">Invoice amounts are shown to Admin, and to Accounts when ticked.</p>
          : st.length === 0 ? <p className="text-sm text-muted">No invoices for this customer yet.</p> : (
          <>
            <div className="overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm">
              <thead><tr className="border-b border-border text-[11px] uppercase text-muted"><th className="py-1.5">Number</th><th>Kind</th><th>Date</th><th>Due</th><th className="text-right">Total</th><th>Status</th></tr></thead>
              <tbody>{st.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <td className="py-1.5 font-mono text-xs">{r.no ?? 'Draft'}</td>
                  <td className="text-xs">{r.kind ?? '—'}</td>
                  <td className="text-xs">{r.date ? fmtDate(r.date) : '—'}</td>
                  <td className="text-xs">{r.due ? fmtDate(r.due) : '—'}</td>
                  <td className="text-right font-mono text-xs">{isCredit(r) ? '−' : ''}{num(r.currency, Number(r.total ?? 0))}</td>
                  <td className="text-xs">{docWord(r, kl)}{docWord(r, kl) === 'Paid' && r.paid_at ? ` ${fmtDate(r.paid_at)}` : ''}</td>
                </tr>))}</tbody></table></div>
            <p className="mt-2 text-xs text-text-2">
              {sums.map((t) => <span key={t.currency} className="mr-4">{t.currency}: billed {num(t.currency, t.billed)}{t.credit > 0 ? ` · credit notes ${num(t.currency, t.credit)}` : ''} · paid with TDS {num(t.currency, t.settled)} · <span className="font-semibold text-text">{t.left < -0.005 ? `in credit ${num(t.currency, -t.left)}` : `outstanding ${num(t.currency, t.left)}`}</span></span>)}
              {!!pf?.n && <span className="block pt-1" data-testid="statement-proformas">Unpaid proformas {num('INR', pf.inr)} ({pf.n}), not billed yet and not in the figure above.</span>}
              {sums.length === 0 && !pf?.n && 'Nothing billed yet (Proformas are not counted).'}
            </p>
          </>
        )}
      </section>
    </div>
  )
}
