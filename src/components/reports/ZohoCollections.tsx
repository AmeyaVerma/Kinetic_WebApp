import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ui/Card'
import { fmtDate } from '../../lib/dates'

interface Row { zoho_contact_id: string; customer: string; party_id: string | null; open_invoices: number; outstanding: number; overdue: number; oldest_due: string | null; b0: number; b1_30: number; b31_60: number; b61_90: number; b90: number }
const inr = (v: number) => Number(v ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })

/**
 * Z4: collections list and receivables ageing, both read from Zoho's open invoices (the copy made by the last Zoho check). Per Zoho customer,
 * with the ERP customer name where the Z2 link exists. Zoho stays the books: nothing here changes a figure.
 */
export function ZohoCollectionsReport() {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    void Promise.resolve(supabase.rpc('zoho_collections')).then(({ data, error }) => { if (error) setErr(error.message); else setRows((data as Row[]) ?? []) })
  }, [])
  if (err) return <p className="rounded-btn bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>
  if (!rows) return <p className="text-sm text-muted">Loading…</p>
  const sum = (k: keyof Row) => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0)
  return (
    <Card className="space-y-3 p-4">
      <div>
        <p className="text-sm font-semibold text-heading">Collections and ageing (from Zoho)</p>
        <p className="text-xs text-muted">Open invoices as Zoho shows them at the last Zoho check. Ageing counts days past the due date. All in INR.</p>
      </div>
      {!rows.length ? <p className="text-sm text-muted">Nothing open, or the Zoho check has not run yet (Home page, Zoho check).</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="border-b border-line text-left text-muted">
              <th className="py-1.5 pr-2">Customer</th><th className="pr-2 text-right">Open</th><th className="pr-2 text-right">Outstanding</th><th className="pr-2 text-right">Overdue</th><th className="pr-2">Oldest due</th>
              <th className="pr-2 text-right">Not due</th><th className="pr-2 text-right">1–30</th><th className="pr-2 text-right">31–60</th><th className="pr-2 text-right">61–90</th><th className="text-right">90+</th>
            </tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.zoho_contact_id} className="border-b border-line last:border-0">
                  <td className="py-1.5 pr-2 font-medium text-heading">{r.customer}{!r.party_id && <span className="ml-1 text-[10px] font-normal text-muted">(not linked)</span>}</td>
                  <td className="pr-2 text-right">{r.open_invoices}</td><td className="pr-2 text-right font-semibold">{inr(r.outstanding)}</td><td className="pr-2 text-right text-er">{inr(r.overdue)}</td>
                  <td className="pr-2">{r.oldest_due ? fmtDate(r.oldest_due) : '—'}</td>
                  <td className="pr-2 text-right">{inr(r.b0)}</td><td className="pr-2 text-right">{inr(r.b1_30)}</td><td className="pr-2 text-right">{inr(r.b31_60)}</td><td className="pr-2 text-right">{inr(r.b61_90)}</td><td className="text-right">{inr(r.b90)}</td>
                </tr>
              ))}
              <tr className="font-semibold"><td className="py-1.5 pr-2">Total</td><td className="pr-2 text-right">{sum('open_invoices')}</td><td className="pr-2 text-right">{inr(sum('outstanding'))}</td><td className="pr-2 text-right">{inr(sum('overdue'))}</td><td />
                <td className="pr-2 text-right">{inr(sum('b0'))}</td><td className="pr-2 text-right">{inr(sum('b1_30'))}</td><td className="pr-2 text-right">{inr(sum('b31_60'))}</td><td className="pr-2 text-right">{inr(sum('b61_90'))}</td><td className="text-right">{inr(sum('b90'))}</td></tr>
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
