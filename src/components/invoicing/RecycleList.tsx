import { Fragment, useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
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
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const ffShipments = useDataStore((s) => s.ffShipments)
  const reload = useCallback(async () => {
    const d = await supabase.rpc('list_deleted_invoices_detail')
    if (!d.error) { setRows((d.data as DeletedRow[]) ?? []); return }
    const { data } = await supabase.rpc('list_deleted_invoices')
    setRows((data as DeletedRow[]) ?? [])
  }, [])
  useEffect(() => { void reload() }, [reload])
  const restore = async ({ id, number, doc_kind, booking_ref }: DeletedRow) => {
    const { error } = await supabase.rpc('restore_invoice', { p_id: id })
    setAsking(null); setMsg(error ? { text: error.message, bad: true } : { text: `${doc_kind} ${number} is restored. It is back ${booking_ref ? `on ${booking_ref} and ` : ''}in the accounts.`, bad: false })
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
      {msg && <p role={msg.bad ? 'alert' : 'status'} className={`mt-2 flex items-start gap-1.5 text-fs-body font-medium ${msg.bad ? 'text-danger' : 'text-text'}`}>{!msg.bad && <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden="true" />}{msg.text}</p>}
      {rows === null ? <p className="mt-2 text-xs text-muted">Loading...</p> : rows.length === 0 ? <p className="mt-2 text-xs text-muted">Nothing has been deleted in the last 30 days.</p> : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left text-xs">
            <thead><tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted"><th className="py-1.5 pr-3">Number</th><th className="pr-3">Kind</th><th className="pr-3">Booking</th><th className="pr-3">Party</th><th className="pr-3 text-right">Total</th><th className="pr-3">Deleted on</th><th className="pr-3">Deleted by</th><th className="pr-3">Reason</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <Fragment key={r.id}>
                <tr className={asking === r.id ? '' : 'border-b border-border last:border-0'}>
                  <td className="py-2 pr-3 font-mono font-semibold text-text">{r.number}</td>
                  <td className="pr-3">{r.doc_kind}</td>
                  <td className="pr-3">{bookingLink(r)}</td>
                  <td className="pr-3">{r.party_name ?? '—'}</td>
                  <td className="pr-3 text-right font-mono">{r.currency} {money(Number(r.grand_total ?? 0))}</td>
                  <td className="pr-3">{fmtDate(r.deleted_at)}</td>
                  <td className="pr-3">{r.deleted_by ?? '—'}</td>
                  <td className="pr-3">{r.delete_reason ?? '—'}</td>
                  <td className="text-right"><Button size="sm" variant="secondary" disabled={asking === r.id} why="Answer the question below" onClick={() => { setMsg(null); setAsking(r.id) }}>Restore</Button></td>
                </tr>
                {/* it counts in the accounts again and only an Admin can delete it once more, so it asks once, on the row itself */}
                {asking === r.id && (
                  <tr className="border-b border-border last:border-0"><td colSpan={9} className="pb-3">
                    <div role="group" aria-label={`Restore ${r.number}?`} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card bg-amber-50 px-3 py-2 text-fs-body text-text dark:bg-surface-2" data-testid="restore-ask">
                      <AlertTriangle size={16} className="-mr-1 shrink-0 text-warning" aria-hidden="true" />
                      <span className="min-w-0"><b className="font-semibold">Restore {r.number} for {r.currency} {money(Number(r.grand_total ?? 0))}?</b> {r.delete_reason ? `It was deleted as: ${r.delete_reason.replace(/\.$/, '')}.` : 'No reason was written when it was deleted.'}</span>
                      <span className="ml-auto flex gap-2"><Button size="sm" variant="secondary" onClick={() => setAsking(null)}>No, leave it</Button><Button size="sm" onClick={() => restore(r)}>Yes, restore</Button></span>
                    </div>
                  </td></tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
