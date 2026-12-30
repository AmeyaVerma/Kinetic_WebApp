import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { fmtDate, inr, useCfsUi } from '../../lib/cfs/core'
import { loadFxTdsFormat, tdsDaysLate, useTdsPending, type TdsLate, type TdsPendingRow } from '../../lib/cfs/tds'
import { downloadTdsFormat } from '../../lib/tdsFormat'
import { Button } from '../ui/Button'
import { FxPanel } from './FxCards'
import { Note } from './ui'

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`
export const tdsWord = (r: TdsPendingRow) => { const d = tdsDaysLate(r); return d === null ? 'After the tax invoice' : d > 0 ? `${days(d)} late` : d === 0 ? 'Due today' : `${days(-d)} left` }

/** Siddharth, 30 Dec: "a small card on the invoices page ... number of TDS declarations pending", for staff and the MD. Shown only when there is one. */
export function TdsPendingCard({ limit = 4, again, onShowAll }: { limit?: number; again?: unknown; onShowAll: () => void }) {
  const { cfs } = useCfsUi(); const r = useTdsPending(again)
  const rows = r.rows.filter((x) => cfs === 'all' || !x.partner_code || x.partner_code === cfs); const late = rows.filter((x) => (tdsDaysLate(x) ?? 0) > 0).length
  if (!rows.length) return null
  return (
    <FxPanel title="TDS declarations pending">
      <div className="fxc-figure" data-testid="fx-tds-pending"><b>{rows.length}</b><span>{late ? `${late} late: the customer’s next tax invoice waits` : `${rows.length === 1 ? 'invoice' : 'invoices'} with TDS deducted, due 3 days after the tax invoice`}</span></div>
      <div className="fxc-todo">
        {rows.slice(0, limit).map((x) => { const l = (tdsDaysLate(x) ?? 0) > 0; return (
          <div key={x.id} className="fxc-todo-row">
            <span className={`fxc-dot ${l ? 'is-red' : 'is-amber'}`} aria-hidden="true" />
            <Link to={`/cfs/invoices/${x.id}`} className="fxc-todo-text"><span className="fxc-todo-title">{x.no} · {x.customer}</span><span className="fxc-todo-note">{[x.jo_no, `TDS ₹ ${inr(Number(x.tds))}`, x.due ? `due ${fmtDate(x.due)}` : null].filter(Boolean).join(' · ')} · <b className={l ? 'text-er' : 'text-wa'}>{tdsWord(x)}</b></span></Link>
            <Link to={`/cfs/invoices/${x.id}`} className="fxc-btn">Open</Link>
          </div>) })}
      </div>
      <button type="button" className="fxc-panel-link mt-2" onClick={onShowAll}>Show all in the report →</button>
    </FxPanel>
  )
}

/** On a proforma whose tax invoice waits for another job order's declaration. */
export function TdsHoldNote({ late }: { late: TdsLate[] }) {
  if (!late.length) return null
  return (
    <div data-testid="fx-tds-hold"><Note tone="red">The tax invoice waits: the TDS declaration of {late.map((l, i) => <span key={l.id}>{i > 0 && ', '}<Link className="font-semibold underline" to={`/cfs/invoices/${l.id}`}>{l.no}</Link> ({[l.jo_no, `tax invoice of ${fmtDate(l.made_on)}`].filter(Boolean).join(', ')})</span>)} is not in, and the 3 days are over. This proforma can still be sent and paid. Upload the declaration there, in Payments, and the tax invoice can be issued.</Note></div>
  )
}

/** The declaration as a Word file with this invoice on it, for the customer's letterhead. */
export function FxTdsFormatButton({ invoice }: { invoice: string }) {
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false)
  const get = async () => {
    setBusy(true); setMsg('')
    try { const d = await loadFxTdsFormat(invoice); if (!d?.invoices.length) throw new Error(); await downloadTdsFormat(d, d.invoices[0]) } catch { setMsg('The format could not be made. Try again.') }
    setBusy(false)
  }
  return <span className="inline-flex flex-wrap items-center gap-2"><Button size="sm" variant="secondary" disabled={busy} title="Word file for the customer's letterhead: they fill in the blanks, sign, stamp and send it back" onClick={() => void get()}><Download size={13} aria-hidden /> Format for the customer</Button>{msg && <span className="text-er">{msg}</span>}</span>
}
