import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { fmtDate } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'

/**
 * Deleted invoices (30-day recycle list). 20 Dec (page plan, Ameya "Build it"): at RKS it sits in Settings > Bin and year close; it was the
 * Deleted tab of Invoicing. Kinetic still opens it from Invoicing.
 */
type DeletedRow = { id: string; number: string; doc_kind: string; party_name: string | null; currency: string; grand_total: number | null; deleted_at: string; delete_reason: string | null; deleted_by?: string | null; booking_ref?: string | null; ff_shipment_id?: string | null }

/** #98: who deleted each invoice and which booking it was on (0890's list_deleted_invoices_detail; the old list until it is applied). */
export function RecycleList({ onRestored }: { onRestored: () => void }) {
  const [rows, setRows] = useState<DeletedRow[] | null>(null)
  const [msg, setMsg] = useState('')
  const ffShipments = useDataStore((s) => s.ffShipments)
  const reload = useCallback(async () => {
    const d = await supabase.rpc('list_deleted_invoices_detail')
    if (!d.error) { setRows((d.data as DeletedRow[]) ?? []); return }
    const { data } = await supabase.rpc('list_deleted_invoices')
    setRows((data as DeletedRow[]) ?? [])
  }, [])
  useEffect(() => { void reload() }, [reload])
  const restore = async (id: string) => {
    const { error } = await supabase.rpc('restore_invoice', { p_id: id })
    setMsg(error ? error.message : 'Restored.')
    await reload()
    if (!error) onRestored()
  }
  const bookingLink = (r: DeletedRow) => {
    const f = r.ff_shipment_id ? ffShipments.find((x) => x.dbId === r.ff_shipment_id) : null
    const ref = f?.ref ?? r.booking_ref
    if (!ref) return <span className="text-muted">—</span>
    return f ? <Link to={`/freight/${f.id}?tab=invoicing`} className="font-mono text-link hover:underline">{ref}</Link> : <span className="font-mono">{ref}</span>
  }
  return (
    <div className="px-4 py-3">
      <p className="text-xs font-semibold text-text">Deleted invoices stay here for 30 days, then they are gone for good.</p>
      {rows === null ? <p className="mt-2 text-xs text-muted">Loading...</p> : rows.length === 0 ? <p className="mt-2 text-xs text-muted">Nothing has been deleted in the last 30 days.</p> : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-xs">
            <thead><tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted"><th className="py-1.5 pr-3">Number</th><th className="pr-3">Kind</th><th className="pr-3">Booking</th><th className="pr-3">Party</th><th className="pr-3 text-right">Total</th><th className="pr-3">Deleted on</th><th className="pr-3">Deleted by</th><th className="pr-3">Reason</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <td className="py-2 pr-3 font-mono font-semibold text-text">{r.number}</td>
                  <td className="pr-3">{r.doc_kind}</td>
                  <td className="pr-3">{bookingLink(r)}</td>
                  <td className="pr-3">{r.party_name ?? '—'}</td>
                  <td className="pr-3 text-right font-mono">{r.currency} {money(Number(r.grand_total ?? 0))}</td>
                  <td className="pr-3">{fmtDate(r.deleted_at)}</td>
                  <td className="pr-3">{r.deleted_by ?? '—'}</td>
                  <td className="pr-3">{r.delete_reason ?? '—'}</td>
                  <td className="text-right"><Button size="sm" variant="secondary" onClick={() => void restore(r.id)}>Restore</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {msg && <p className="mt-1 text-xs text-muted">{msg}</p>}
    </div>
  )
}
