import { useCallback, useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { profitTone } from '../../lib/profitTone'
import { BkCard, Chip, Fact, Skel, amount, bkDate, inr } from './ui'
import { docStatusLabel, matchLabel, type BooksDoc } from '../finance/section/zohoBooksText'

/** 2070: sales, purchases and margin are empty for anyone but an Admin. */
interface ForBooking { sales: number | null; purchases: number | null; margin: number | null; admin?: boolean; docs: BooksDoc[]; suggested: BooksDoc[]; pending_detail: number }

/**
 * Zoho sales and purchases on the booking (19 Dec, Ameya: "match to bookings but only for admin and sudarshan sir"). Drawn only for
 * an Admin or a listed viewer (the server checks again: zoho_books_for_booking refuses everyone else). Figures are before tax, in INR.
 * Read only on Zoho; confirming a container suggestion only links it here.
 */
export function ZohoBooksCard({ ffId }: { ffId: string }) {
  const [d, setD] = useState<ForBooking | null>(null)
  const [err, setErr] = useState('')
  const load = useCallback(() => {
    void supabase.rpc('zoho_books_for_booking', { p_ff: ffId }).then(({ data, error }) => {
      if (error) setErr(error.message); else { setErr(''); setD(data as ForBooking) }
    })
  }, [ffId])
  useEffect(() => { load() }, [load])

  const pick = async (doc: BooksDoc, ff: string | null, notBooking = false) => {
    const { error } = await supabase.rpc('zoho_books_pick', { p_kind: doc.kind, p_zoho_id: doc.zoho_id, p_ff: ff, p_not_booking: notBooking })
    if (error) setErr(error.message); else load()
  }

  const invoices = d?.docs.filter((x) => x.kind === 'invoice') ?? []
  const bills = d?.docs.filter((x) => x.kind === 'bill') ?? []
  return (
    <BkCard title="Zoho sales and purchases" tag={<Chip kind="outline">Admin and Sudarshan</Chip>}
      action={<Link to="/finance/zoho-bookings" className="bk-link flex items-center gap-1 text-[12px] font-semibold">All bookings <ArrowRight size={12} aria-hidden="true" /></Link>}>
      {err && <p className="text-[12px] text-danger">{err}</p>}
      {!d && !err ? <Skel h={60} /> : d && (
        <div className="space-y-3" data-testid="zoho-books-card">
          {d.margin != null && d.admin !== false && <div className="grid grid-cols-3 gap-3">
            <Fact label="Sales (Zoho)" value={<span className="amt-sell">{inr(d.sales ?? 0)}</span>} mono />
            <Fact label="Purchases (Zoho)" value={<span className="amt-buy">{inr(d.purchases ?? 0)}</span>} mono />
            <Fact label="Margin" value={<span className={profitTone(d.margin)}>{inr(d.margin)}</span>} mono />
          </div>}
          <p className="bk-caption">Before tax, in INR at each document's own rate. Drafts and void documents are not counted.{d.pending_detail ? ` ${d.pending_detail} document(s) not read in full yet, so their total with tax is used for now.` : ''}</p>
          {d.docs.length === 0 && d.suggested.length === 0 && <p className="bk-muted text-[13px]">No Zoho invoice or bill names this booking yet.</p>}
          {[['Sales invoices', invoices], ['Purchase bills', bills]].map(([label, rows]) => (rows as BooksDoc[]).length > 0 && (
            <div key={label as string}>
              <p className="bk-label mb-1">{label as string}</p>
              <ul className="divide-y divide-[var(--bk-line,#e5e7eb)] text-[12px]">
                {(rows as BooksDoc[]).map((x) => (
                  <li key={x.zoho_id} className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5 ${x.counts ? '' : 'opacity-60'}`}>
                    <span className="bk-mono font-semibold">{x.number || x.zoho_id}</span>
                    <span className="min-w-0 flex-1 truncate">{x.party}</span>
                    <span>{bkDate(x.date)}</span>
                    <span>{docStatusLabel(x.status)}</span>
                    <span className="bk-mono">{x.currency === 'INR' ? inr(x.inr) : `${amount(x.sub_total ?? x.total, x.currency)} · ${inr(x.inr)}`}</span>
                    <span className="bk-muted">{matchLabel(x)}</span>
                    {x.match_state === 'picked' && <button type="button" className="bk-link text-[12px]" onClick={() => void pick(x, null)}>Undo</button>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {d.suggested.length > 0 && (
            <div>
              <p className="bk-label mb-1">May belong here (to confirm)</p>
              <ul className="divide-y divide-[var(--bk-line,#e5e7eb)] text-[12px]">
                {d.suggested.map((x) => (
                  <li key={x.zoho_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                    <span className="bk-mono font-semibold">{x.number || x.zoho_id}</span>
                    <span>{x.kind === 'invoice' ? 'Invoice' : 'Bill'}</span>
                    <span className="min-w-0 flex-1 truncate">{x.party}</span>
                    <span className="bk-mono">{inr(x.inr)}</span>
                    <span className="bk-muted">{matchLabel(x)}</span>
                    <button type="button" className="rounded-btn border border-border px-2 py-0.5 text-[12px] hover:bg-surface-head" onClick={() => void pick(x, ffId)}>Link to this booking</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </BkCard>
  )
}
