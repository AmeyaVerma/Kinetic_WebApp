import { useCallback, useEffect, useState } from 'react'
import { Link2, Pencil } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { useZohoBooksAccess } from '../../../lib/zohoBooks'
import { PopoverPanel } from '../../ui/PopoverPanel'
import type { ApDoc } from './staffFinanceCalc'
import type { BooksDoc } from './zohoBooksText'

/**
 * Link a Zoho bill to its booking from the Purchase register (and the open bills under Payables). Ameya, 19 Dec: "add an option to
 * link the booking in the purchase list". It uses the same server door as Finance › Zoho by booking (zoho_books_pick, SQL 1950):
 * the link lives in the ERP only, nothing is written to Zoho, a person's link is never overwritten by the sync, and a linked bill
 * counts as that booking's purchase (SQL 1960). Only an Admin or a listed viewer (Sudarshan on RKS) may link; the server checks it.
 */

type Cand = { id: string; ref: string; customer: string | null }
type Hit = { id: string; ref: string; customer_name: string | null; hbl_no: string | null; mbl_no: string | null }
/** What a person changed on this screen, by Zoho bill id, laid over the list until it is read again. */
type Override = { booking_ref: string | null; ff_shipment_id: string | null }

export interface BillLinks {
  can: boolean
  apply: (rows: ApDoc[]) => ApDoc[]
  cands: (zohoId: string) => Cand[]
  save: (zohoId: string, ff: string | null, notBooking?: boolean) => Promise<string | null>
}

export function useBillLinks(): BillLinks {
  const { show } = useZohoBooksAccess()
  const [cands, setCands] = useState<Record<string, Cand[]>>({})
  const [over, setOver] = useState<Record<string, Override>>({})
  useEffect(() => {
    if (!show) return
    void supabase.rpc('zoho_books_review', { p_kind: 'bill' }).then(({ data }) => {
      const m: Record<string, Cand[]> = {}
      for (const d of (data ?? []) as BooksDoc[]) if (d.candidates?.length) m[d.zoho_id] = d.candidates
      setCands(m)
    })
  }, [show])
  const apply = useCallback((rows: ApDoc[]) => (Object.keys(over).length ? rows.map((r) => (over[r.doc_id] ? { ...r, ...over[r.doc_id] } : r)) : rows), [over])
  const save = useCallback(async (zohoId: string, ff: string | null, notBooking = false) => {
    const { data, error } = await supabase.rpc('zoho_books_pick', { p_kind: 'bill', p_zoho_id: zohoId, p_ff: ff, p_not_booking: notBooking })
    if (error) return error.message
    const d = data as BooksDoc
    setOver((o) => ({ ...o, [zohoId]: { booking_ref: d.counts ? d.ff_ref : null, ff_shipment_id: d.counts ? d.ff_id : null } }))
    return null
  }, [])
  return { can: show, apply, cands: (id) => cands[id] ?? [], save }
}

const btn = 'inline-flex items-center gap-1 rounded-btn border border-border px-2 py-0.5 text-[12px] text-text-2 hover:border-accent hover:text-accent'

/** The Booking cell of a bill row: its booking with a pencil to change it, or "Link booking". Clicks here never open the row. */
export function BillBookingCell({ row, links }: { row: ApDoc; links: BillLinks }) {
  const [open, setOpen] = useState(false)
  if (!links.can) return <>{row.booking_ref ?? '—'}</>
  return (
    <span className="relative inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {row.booking_ref
        ? <>
            <span className="font-medium text-text">{row.booking_ref}</span>
            <button type="button" aria-label={`Change the booking of bill ${row.number}`} title="Change booking" className="rounded p-0.5 text-text-muted hover:text-accent" onClick={() => setOpen(true)}><Pencil size={12} /></button>
          </>
        : <button type="button" className={btn} onClick={() => setOpen(true)}>
            <Link2 size={12} />Link booking{links.cands(row.doc_id).length > 0 && <span className="rounded-full bg-accent-tint px-1.5 text-[10.5px] text-accent">{links.cands(row.doc_id).length}</span>}
          </button>}
      {open && <PickPanel row={row} links={links} onClose={() => setOpen(false)} />}
    </span>
  )
}

function PickPanel({ row, links, onClose }: { row: ApDoc; links: BillLinks; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const sugg = links.cands(row.doc_id)

  useEffect(() => {
    const t = q.replace(/[^A-Za-z0-9 /-]/g, '').trim()
    if (t.length < 3) { setHits([]); return }
    const h = setTimeout(() => {
      void supabase.from('ff_shipments').select('id, ref, customer_name, hbl_no, mbl_no').is('deleted_at', null)
        .or(['ref', 'hbl_no', 'mbl_no', 'customer_name'].map((c) => `${c}.ilike.%${t}%`).join(','))
        .order('ref', { ascending: false }).limit(10)
        .then(({ data, error }) => { setHits(error ? [] : ((data as Hit[]) ?? [])); if (error) setMsg(error.message) })
    }, 250)
    return () => clearTimeout(h)
  }, [q])

  const go = async (ff: string | null, notBooking = false) => {
    setBusy(true); setMsg('')
    const e = await links.save(row.doc_id, ff, notBooking)
    setBusy(false)
    if (e) setMsg(e); else onClose()
  }

  const pickRow = (id: string, ref: string, sub: string) => (
    <button key={id} type="button" disabled={busy} onClick={() => void go(id)}
      className="flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left text-[12px] hover:bg-surface-head disabled:opacity-60">
      <span className={`font-medium ${ref === row.booking_ref ? 'text-accent' : 'text-text'}`}>{ref}</span>
      <span className="truncate text-text-muted">{sub}</span>
    </button>
  )

  return (
    <PopoverPanel onClose={onClose} title={`Booking for bill ${row.number}`} className="md:w-[340px]">
      <div className="space-y-2 p-2">
        <p className="text-[12px] text-text-2"><b className="text-text">{row.number}</b> · {row.vendor}</p>
        {sugg.length > 0 && (
          <div>
            <p className="px-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted">Found in the bill</p>
            {sugg.map((c) => pickRow(c.id, c.ref, c.customer ?? ''))}
          </div>
        )}
        <input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Booking no., HBL, MBL or customer"
          aria-label="Search bookings" className="w-full rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text" />
        {q.trim().length >= 3 && hits.length === 0 && <p className="px-2 text-[12px] text-text-muted">No booking found.</p>}
        {hits.map((h) => pickRow(h.id, h.ref, [h.customer_name, h.hbl_no && `HBL ${h.hbl_no}`].filter(Boolean).join(' · ')))}
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-2 pt-2 text-[12px]">
          {row.booking_ref && <button type="button" disabled={busy} className="text-text-muted hover:text-danger hover:underline" onClick={() => void go(null)}>Remove link</button>}
          <button type="button" disabled={busy} className="text-text-muted hover:underline" onClick={() => void go(null, true)}>Not for a booking</button>
        </div>
        <p className="px-2 text-[11px] text-text-muted">Saved in ShippingDesk only. Nothing changes in Zoho.</p>
        {msg && <p className="px-2 text-[12px] text-danger">{msg}</p>}
      </div>
    </PopoverPanel>
  )
}
