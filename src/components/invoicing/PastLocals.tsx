import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { owedAmount } from '../../lib/outstandingByCustomer'
import { portName } from '../../lib/localCharges'
import type { PastLocal } from '../../lib/pastLocals'

/** January change 11 (SQL 4096): the customer's earlier local invoices, or null when this customer's do not start from them (the database says so). */
export function usePastLocals(on: boolean, ffId: string | null, partyId: string | null, invoiceId: string | null): PastLocal[] | null {
  const key = on && ffId && partyId ? `${ffId}|${partyId}|${invoiceId ?? ''}` : null
  const [got, setGot] = useState<{ key: string; rows: PastLocal[] | null } | null>(null)
  useEffect(() => {
    if (!key) return
    let live = true
    void supabase.rpc('lc_past_invoices', { p_ff: ffId, p_party: partyId, p_invoice: invoiceId }).then(({ data, error }) => { if (live) setGot({ key, rows: error ? null : (data as PastLocal[] | null) }) })
    return () => { live = false }
  }, [key, ffId, partyId, invoiceId])
  return key && got?.key === key ? got.rows : null
}

/** Under the lines: same line, POL and final destination first, then the others, newest first. */
export function PastLocals({ rows }: { rows: PastLocal[] }) {
  const [all, setAll] = useState(false), shown = all ? rows : rows.slice(0, 6)
  const cell = 'whitespace-nowrap px-3 py-2', head = 'whitespace-nowrap px-3 py-2 text-left font-semibold'
  return (
    <section aria-label="Past local invoices" data-testid="past-locals" className="rounded-btn border border-border text-[13px] text-text">
      <h3 className="px-3 pt-2.5 text-[14px] font-semibold text-heading">Past local invoices of this customer</h3>
      {!rows.length ? <p className="px-3 pb-3 pt-1 text-text-2">None yet.</p> : <div className="overflow-x-auto" tabIndex={0}>
        <table className="w-full">
          <thead><tr className="border-b border-border text-[12px] text-text-2">{['Invoice', 'Date', 'Booking', 'Line', 'POL', 'Final destination', 'Containers'].map((h) => <th key={h} scope="col" className={head}>{h}</th>)}<th scope="col" className={`${head} !text-right`}>Before GST, INR</th></tr></thead>
          <tbody>{shown.map((r) => (
            <tr key={r.id} className={`border-b border-border last:border-0 ${r.same ? 'bg-surface-2 font-medium' : ''}`} data-same={r.same || undefined}>
              <td className={cell}><Link target="_blank" rel="noopener" to={`/freight/${r.ff}?tab=invoicing&invoice=${r.id}`} className="text-link underline">{r.no}</Link>{r.same && <span className="ml-2 text-[12px] text-text-2">same route</span>}</td>
              <td className={cell}>{fmtDate(r.day)}</td><td className={cell}>{r.ref}</td><td className={cell}>{r.line ?? '—'}</td><td className={cell}>{r.pol ? portName(r.pol) : '—'}</td><td className={cell}>{r.dest ? portName(r.dest) : '—'}</td><td className={cell}>{r.boxes ?? '—'}</td>
              <td className={`${cell} text-right tabular-nums`}>{owedAmount('INR', r.taxable)}</td>
            </tr>))}</tbody>
        </table>
      </div>}
      {rows.length > 6 && <button type="button" onClick={() => setAll(!all)} className="px-3 py-2 font-semibold text-link underline max-md:min-h-11">{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </section>
  )
}
