import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Badge } from '../ui/Badge'

interface Stmt {
  invoice_id: string
  invoice_no: string
  doc_kind: string | null
  invoice_date: string | null
  due_date: string | null
  currency: string | null
  total_inr: number | string | null
  status: string | null
  paid_at: string | null
  paid_amount: number | string | null
}
interface Bk {
  id: string
  booking_ref: string
  direction: string
  pol: string | null
  pod: string | null
  etd: string | null
  cancelled: boolean | null
}

const inr = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const dmy = (v: string | null) => (v ? new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—')

/**
 * Real bookings and statement of account for one customer (REQ-133, 131), read
 * from the database. The statement comes from account_statement(), which only
 * Finance, Admin and Management may call for staff; for others it is empty.
 */
export function CustomerAccountTab({ partyId }: { partyId: string }) {
  const [bookings, setBookings] = useState<Bk[]>([])
  const [stmt, setStmt] = useState<Stmt[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let live = true
    void (async () => {
      const [b, s] = await Promise.all([
        supabase.from('bookings').select('id, booking_ref, direction, pol, pod, etd, cancelled').eq('booking_party_id', partyId).order('created_at', { ascending: false }).limit(100),
        supabase.rpc('account_statement', { p_party: partyId }),
      ])
      if (!live) return
      setBookings((b.data as Bk[]) ?? [])
      setStmt((s.data as Stmt[]) ?? [])
      setLoading(false)
    })()
    return () => {
      live = false
    }
  }, [partyId])

  const live = stmt.filter((r) => r.status !== 'Cancelled')
  const total = live.reduce((a, r) => a + Number(r.total_inr ?? 0), 0)
  const paid = live.filter((r) => r.paid_at).reduce((a, r) => a + Number(r.paid_amount ?? r.total_inr ?? 0), 0)

  if (loading) return <p className="text-xs text-muted">Loading…</p>
  return (
    <div className="space-y-5">
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Bookings ({bookings.length})</p>
        {bookings.length === 0 && <p className="text-xs text-muted">No bookings for this customer.</p>}
        {bookings.map((b) => (
          <div key={b.id} className="flex items-center justify-between gap-3 border-b border-line py-1.5 text-xs last:border-0">
            <Link to={`/nvocc/${b.booking_ref}`} className="font-mono font-medium text-link hover:underline">{b.booking_ref}</Link>
            <span className="text-muted">{b.direction} · {b.pol ?? '—'} → {b.pod ?? '—'} · {dmy(b.etd)}</span>
            {b.cancelled && <Badge tone="danger" label="Cancelled" />}
          </div>
        ))}
      </div>
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Statement of account</p>
        {stmt.length === 0 ? (
          <p className="text-xs text-muted">No invoice records visible to your role.</p>
        ) : (
          <>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[10px] uppercase tracking-wide text-muted">
                  <th className="py-1.5 pr-3 font-medium">Invoice</th>
                  <th className="py-1.5 pr-3 font-medium">Date</th>
                  <th className="py-1.5 pr-3 font-medium">Due</th>
                  <th className="py-1.5 pr-3 text-right font-medium">Total (INR)</th>
                  <th className="py-1.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {stmt.map((r) => (
                  <tr key={r.invoice_id} className="border-b border-line last:border-0">
                    <td className="py-1.5 pr-3 font-mono">{r.invoice_no}</td>
                    <td className="py-1.5 pr-3">{dmy(r.invoice_date)}</td>
                    <td className="py-1.5 pr-3">{dmy(r.due_date)}</td>
                    <td className="py-1.5 pr-3 text-right font-mono">{inr(Number(r.total_inr ?? 0))}</td>
                    <td className="py-1.5">{r.status === 'Cancelled' ? 'Cancelled' : r.paid_at ? `Paid ${dmy(r.paid_at)}` : 'Unpaid'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-body">
              Invoiced ₹{inr(total)} · Paid ₹{inr(paid)} · <span className="font-semibold text-heading">Outstanding ₹{inr(total - paid)}</span>
            </p>
          </>
        )}
      </div>
    </div>
  )
}
