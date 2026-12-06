import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'

interface Bill { bill_id: string; bill_no: string; vendor_invoice_no: string | null; bill_date: string; booking_ref: string; ff_shipment_id: string; currency: string; amount: number; paid: number; outstanding: number; status: string }

/**
 * Approved purchase invoices from this agent: what we owe them, in each bill's own currency. A payment reduces the amount owed.
 * Bills still waiting for an Admin (or rejected) are not shown. Totals are kept per currency; nothing is converted.
 */
export function PurchaseBillsTab({ agentId, month }: { agentId: string; month: string }) {
  const [rows, setRows] = useState<Bill[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    void supabase.rpc('soa_purchase_bills', { p_agent: agentId, p_month: month }).then(({ data, error }) => {
      if (!live) return
      if (error) { setErr(error.message); setRows([]); return }
      setRows(((data as Bill[]) ?? []).map((b) => ({ ...b, amount: Number(b.amount), paid: Number(b.paid ?? 0), outstanding: Number(b.outstanding ?? b.amount) })))
    })
    return () => { live = false }
  }, [agentId, month])
  const totals = useMemo(() => {
    const t = new Map<string, number>()
    for (const b of rows ?? []) t.set(b.currency, (t.get(b.currency) ?? 0) + b.outstanding)
    return [...t.entries()]
  }, [rows])
  if (rows === null) return <p className="text-sm text-muted">Loading…</p>
  return (
    <div className="rounded-[18px] border border-line bg-surface p-5">
      <p className="text-sm font-semibold text-heading">Purchase invoices we owe this agent</p>
      <p className="mt-1 text-xs text-muted">Approved bills only, in the bill's own currency. Payments reduce the amount owed. Bills waiting for approval are not listed. This does not change the net payable above.</p>
      {err && <p className="mt-2 text-xs text-er">{err}</p>}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted"><th className="py-2 pr-3">Bill</th><th className="pr-3">Vendor invoice</th><th className="pr-3">Date</th><th className="pr-3">Booking</th><th className="pr-3">Cur.</th><th className="pr-3 text-right">Amount</th><th className="pr-3 text-right">Paid</th><th className="text-right">Owed</th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.bill_id} className="border-b border-line">
                <td className="py-2 pr-3 font-medium">{b.bill_no}</td><td className="pr-3">{b.vendor_invoice_no ?? '—'}</td><td className="pr-3">{fmtDate(b.bill_date)}</td>
                <td className="pr-3"><Link className="text-link hover:underline" to={`/freight/${b.booking_ref}`}>{b.booking_ref}</Link></td>
                <td className="pr-3">{b.currency}</td><td className="pr-3 text-right">{money(b.amount)}</td><td className="pr-3 text-right">{money(b.paid)}</td><td className="text-right font-semibold">{money(b.outstanding)}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-muted">No approved purchase invoice from this agent for this month.</td></tr>}
          </tbody>
        </table>
      </div>
      {totals.length > 0 && <p className="mt-3 text-sm font-semibold text-heading">Total owed: {totals.map(([c, v]) => `${c} ${money(v)}`).join(' · ')}</p>}
    </div>
  )
}
