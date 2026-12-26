import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { amountIn } from '../finance/shared'

/** D2 (SQL 3663): the bank lines matched to an NVOCC booking, its invoices or its vendor invoices, for people who see the bank lines. Nothing is drawn while there are none. */
interface Row { id: string; kind: string; direction: 'in' | 'out'; amount: number; doc_no: string | null; party: string | null; date: string; payee: string; reference: string; note: string | null; by: string | null }
const what = (r: Row) => (r.kind === 'receipt' ? `Payment on ${r.doc_no ?? 'an invoice'}` : r.kind === 'bill' ? `Bill ${r.doc_no ?? ''}` : r.kind === 'refund' ? `Refund of ${r.doc_no ?? 'a credit note'}` : r.note || r.doc_no || 'This booking')
export function BookingBankLines({ bookingId, again }: { bookingId: string; /** read once more when this changes */ again: unknown }) {
  const [rows, setRows] = useState<Row[]>([])
  useEffect(() => {
    let live = true
    void supabase.rpc('bank_links_for_booking', { p_booking: bookingId }).then(({ data, error }) => { if (live) setRows(error ? [] : ((data as Row[] | null) ?? [])) })
    return () => { live = false }
  }, [bookingId, again])
  if (!rows.length) return null
  return (
    <section aria-label="Bank lines matched to this booking" data-testid="booking-bank-lines">
      <h4 className="text-sm font-semibold text-heading">Bank lines matched to this booking</h4>
      <ul className="mt-1 divide-y divide-line text-[13px]">{rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2">
          <span className="min-w-0"><b className="font-semibold text-heading">{what(r)}</b><span className="block text-xs text-muted">{[fmtDate(r.date), r.payee || r.party, r.reference && `ref ${r.reference}`, r.by && `matched by ${r.by}`].filter(Boolean).join(' · ')}</span></span>
          <span className="whitespace-nowrap font-mono text-heading">{r.direction === 'in' ? 'In' : 'Out'} {amountIn('INR', Number(r.amount))}</span>
        </li>))}</ul>
    </section>
  )
}
