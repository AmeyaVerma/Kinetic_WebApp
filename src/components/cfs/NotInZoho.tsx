import { Link } from 'react-router-dom'
import { useCfsUi, useRows, fmtDate, inr } from '../../lib/cfs/core'
import { AdminOnlyTag, useIsAdminView } from '../ui/AdminOnlyTag'
import { FxPanel } from './FxCards'

export interface ZohoGapInv { id: string; invoice_no: string; invoice_date: string; customer_name: string; total: number; status: string; zoho_ref: string | null }

/** Issued Fedrex sales invoices that have no Zoho reference yet (the push to Zoho has not booked them), of the CFS picked on top. */
export function useNotInZoho() {
  const { cfs } = useCfsUi()
  const r = useRows<ZohoGapInv & { partner_code: string | null }>('cfs_invoices', { select: 'id, partner_code, invoice_no, invoice_date, customer_name, total, status, zoho_ref', order: 'invoice_date', limit: 5000, build: (q) => q.eq('status', 'issued').is('zoho_ref', null) })
  return cfs === 'all' ? r : { ...r, rows: r.rows.filter((i) => !i.partner_code || i.partner_code === cfs) }
}

/** "Invoices not in Zoho yet" (Ameya, 21 Dec: "add invoices not booked in zoho yet card in invoices and home"). Count for everyone who sees
 *  invoices, the total for an Admin only, then the oldest few with a link to each. */
export function NotInZohoCard({ limit = 4, onShowAll }: { limit?: number; onShowAll?: () => void }) {
  const r = useNotInZoho()
  const admin = useIsAdminView()
  const rows = [...r.rows].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date))
  const total = rows.reduce((s, i) => s + Number(i.total || 0), 0)
  return (
    <FxPanel title="Invoices not in Zoho yet" link={onShowAll ? undefined : { to: '/cfs/invoices', label: 'Invoices' }}>
      {r.loading ? <p className="fxc-empty">Loading…</p> : !rows.length ? <p className="fxc-empty">Every issued invoice is booked in Zoho.</p> : (<>
        <div className="fxc-figure" data-testid="fx-not-in-zoho"><b>{rows.length}</b><span>issued {rows.length === 1 ? 'invoice has' : 'invoices have'} no Zoho entry</span>
          {admin && <span className="inline-flex items-center gap-2">· ₹ {inr(total)} <AdminOnlyTag /></span>}</div>
        <div className="fxc-todo">
          {rows.slice(0, limit).map((i) => (
            <div key={i.id} className="fxc-todo-row">
              <span className="fxc-dot is-amber" aria-hidden="true" />
              <Link to={`/cfs/invoices/${i.id}`} className="fxc-todo-text"><span className="fxc-todo-title">{i.invoice_no}</span><span className="fxc-todo-note">{i.customer_name} · {fmtDate(i.invoice_date)}</span></Link>
              <Link to={`/cfs/invoices/${i.id}`} className="fxc-btn">Open</Link>
            </div>
          ))}
        </div>
        {(rows.length > limit || onShowAll) && (onShowAll
          ? <button type="button" className="fxc-panel-link mt-2" onClick={onShowAll}>Show only these in the list →</button>
          : <p className="fxc-note">{rows.length - limit} more in Sales invoices.</p>)}
      </>)}
    </FxPanel>
  )
}
