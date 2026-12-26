import { useBackState } from '../../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { RefreshCw } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { zohoFunctionError } from '../../../lib/zohoErrors'
import { profitTone } from '../../../lib/profitTone'
import { useZohoBooksAccess } from '../../../lib/zohoBooks'
import { amountIn } from '../shared'
import { Panel } from '../../reports/ops/Charts'
import { Loading } from '../../ui/Loading'
import { useFinanceFilters } from './financeFilters'
import { FinTable, RuleNote, fmtInr } from './ui'
import { MTick } from '../../ui/motionKit'
import { motionOn } from '../../../lib/motionKit'
import { booksLine, docStatusLabel, matchLabel, type BooksDoc } from './zohoBooksText'

/**
 * Finance › Zoho by booking, RKS (19 Dec, Ameya: "can we pull sales and purchase from zoho?" then "match to bookings but only for
 * admin and sudarshan sir"). Sales invoices and purchase bills read from Zoho Books by the server (SQL 1950, edge function
 * zoho-books-sync), matched to each booking, with the margin before tax in INR. Below: what is left to match, where a person links a
 * document to a booking or marks it as not a booking document (only in the ERP; nothing is written to Zoho).
 * Only an Admin or a listed viewer sees this page; the server refuses everyone else.
 */
interface Row { ff_id: string; ref: string; customer: string | null; booking_type: string | null; sales: number | null; purchases: number | null; margin: number | null; invoices: number; bills: number; sales_balance: number; purchase_balance: number }
/** 2070: sales, purchases and margin come back empty for anyone but an Admin; `admin` says which. */
interface ByBooking { admin?: boolean; rows: Row[]; unmatched: { invoices: number; bills: number; sales: number | null; purchases: number | null } }

const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text'

export function ZohoByBooking() {
  const { access, show, reload } = useZohoBooksAccess()
  const f = useFinanceFilters()
  const [data, setData] = useState<ByBooking | null>(null)
  const [review, setReview] = useState<BooksDoc[] | null>(null)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [syncing, setSyncing] = useState(false)
  // RKS animation 51: the sync icon spins while Zoho is read, then turns into a tick for a second
  const [synced, setSynced] = useState(false)
  useEffect(() => {
    if (!synced) return
    const t = window.setTimeout(() => setSynced(false), 1000)
    return () => window.clearTimeout(t)
  }, [synced])
  const [kind, setKind] = useBackState<'' | 'invoice' | 'bill'>('zoho-by-booking.kind', '')
  const [allDates, setAllDates] = useState(false)
  const from = allDates ? null : f.query.from
  const to = allDates ? null : f.query.to

  const load = useCallback(async () => {
    const [a, b] = await Promise.all([
      supabase.rpc('zoho_books_by_booking', { p_from: from, p_to: to }),
      supabase.rpc('zoho_books_review', { p_kind: kind || null }),
    ])
    const bad = a.error ?? b.error
    if (bad) { setErr(bad.message); return }
    setErr('')
    setData(a.data as ByBooking)
    setReview((b.data ?? []) as BooksDoc[])
  }, [from, to, kind])
  useEffect(() => { if (show) void load() }, [show, load])

  const syncNow = async () => {
    setSyncing(true); setNote('')
    const r = await supabase.functions.invoke('zoho-books-sync', { body: {} })
    setSyncing(false)
    if (r.error) { setNote(await zohoFunctionError(r.error)); return }
    const d = r.data as { busy?: boolean; message?: string; docs_new?: number; details_read?: number }
    if (!d.busy && motionOn()) setSynced(true)
    setNote(d.busy ? (d.message ?? 'A sync is running now.') : `Synced. ${d.docs_new ?? 0} new document(s), ${d.details_read ?? 0} read in full.`)
    reload(); void load()
  }

  const pick = async (doc: BooksDoc, ff: string | null, notBooking = false) => {
    const { error } = await supabase.rpc('zoho_books_pick', { p_kind: doc.kind, p_zoho_id: doc.zoho_id, p_ff: ff, p_not_booking: notBooking })
    if (error) { setNote(error.message); return }
    void load()
  }

  const totals = useMemo(() => (data?.rows ?? []).reduce((t, r) => ({ sales: t.sales + (r.sales ?? 0), purchases: t.purchases + (r.purchases ?? 0) }), { sales: 0, purchases: 0 }), [data])

  if (!access) return <div className="py-10"><Loading /></div>
  if (!show) return <p className="py-6 text-[13px] text-text-muted">This page is for an Admin and the people an Admin named. <Link className="text-link hover:underline" to="/finance">Back to Finance</Link></p>
  const line = booksLine(access, Date.now())
  const margin = totals.sales - totals.purchases
  const admin = data?.admin !== false
  return (
    <div className="space-y-4" data-testid="finance-zoho-bookings">
      <RuleNote>Sales invoices and purchase bills from Zoho Books, matched to each booking: invoices sent from the ERP by their ERP link, bills by the booking no. or HBL no. typed in Zoho's Order Number box (or written in their notes or lines). Amounts are before tax, in INR. Nothing is written to Zoho.</RuleNote>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="inline-flex items-center gap-1.5 rounded-btn border border-border px-3 py-1.5 text-[12px] hover:bg-surface-head disabled:opacity-60"
          disabled={syncing} onClick={() => void syncNow()}>
          {synced ? <span className="inline-flex text-success"><MTick size={13} /></span> : <RefreshCw size={13} className={syncing || access.running ? 'animate-spin m-spin' : ''} />}{syncing ? 'Reading Zoho…' : 'Sync now'}
        </button>
        <span className={`text-[12px] ${line.tone === 'bad' ? 'text-danger' : line.tone === 'quiet' ? 'text-text-muted' : 'text-text'}`}>{line.text}</span>
        {note && <span className="text-[12px] text-text-muted">{note}</span>}
        <label className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-text"><input type="checkbox" checked={allDates} onChange={(e) => setAllDates(e.target.checked)} />All dates (from {access.from_date})</label>
      </div>
      {err && <p className="rounded-card border border-border bg-surface-head px-4 py-3 text-[13px] text-danger">{err}</p>}
      {!data && !err && <div className="py-6"><Loading /></div>}
      {data && (
        <Panel title="Bookings">
          <div className="mb-2 flex flex-wrap gap-4 text-[13px]">
            {/* 2070 (Ameya, 20 Dec: "Hide margin"): totals and margin for an Admin only */}
            {admin && <>
              <span>Sales <b className="amt-sell">{fmtInr(totals.sales)}</b></span>
              <span>Purchases <b className="amt-buy">{fmtInr(totals.purchases)}</b></span>
              <span>Margin <b className={profitTone(margin)}>{fmtInr(margin)}</b></span>
            </>}
            {(data.unmatched.invoices + data.unmatched.bills) > 0 && (
              <span className="text-text-muted">Not matched yet: {data.unmatched.invoices} invoice(s){admin ? ` ${fmtInr(data.unmatched.sales ?? 0)}` : ''}, {data.unmatched.bills} bill(s){admin ? ` ${fmtInr(data.unmatched.purchases ?? 0)}` : ''}</span>
            )}
          </div>
          <FinTable title="Zoho sales and purchases by booking" subtitle={[allDates ? 'All dates' : `${f.query.from} to ${f.query.to}`]} rows={data.rows}
            initialSort={{ col: 'ref', desc: true }} empty="No Zoho document is matched to a booking for these dates."
            total={admin ? { ref: 'Total', sales: fmtInr(totals.sales), purchases: fmtInr(totals.purchases), margin: fmtInr(margin) } : undefined}
            cols={[
              { key: 'ref', label: 'Booking', value: (r) => r.ref, render: (r) => <Link className="text-link hover:underline" to={`/freight/${encodeURIComponent(r.ref)}`}>{r.ref}</Link> },
              { key: 'customer', label: 'Customer', value: (r) => r.customer ?? '' },
              { key: 'type', label: 'Type', value: (r) => r.booking_type ?? '' },
              ...(admin ? [
                { key: 'sales', label: 'Sales', num: true, value: (r: Row) => r.sales ?? 0, render: (r: Row) => fmtInr(r.sales ?? 0) },
                { key: 'purchases', label: 'Purchases', num: true, value: (r: Row) => r.purchases ?? 0, render: (r: Row) => fmtInr(r.purchases ?? 0) },
                { key: 'margin', label: 'Margin', num: true, value: (r: Row) => r.margin ?? 0, render: (r: Row) => <span className={profitTone(r.margin ?? 0)}>{fmtInr(r.margin ?? 0)}</span> },
              ] : []),
              { key: 'docs', label: 'Invoices / bills', value: (r) => `${r.invoices} / ${r.bills}` },
              { key: 'due_in', label: 'To receive', num: true, value: (r) => r.sales_balance, render: (r) => fmtInr(r.sales_balance) },
              { key: 'due_out', label: 'To pay', num: true, value: (r) => r.purchase_balance, render: (r) => fmtInr(r.purchase_balance) },
            ]} />
        </Panel>
      )}
      {review && (
        <Panel title="To match">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={sel}>
              <option value="">Invoices and bills</option><option value="invoice">Sales invoices</option><option value="bill">Purchase bills</option>
            </select>
            <span className="text-[12px] text-text-muted">Zoho documents with no booking found, more than one possible booking, or a container match to confirm. Newest first.</span>
          </div>
          <FinTable title="Zoho documents to match" rows={review} initialSort={{ col: 'date', desc: true }} empty="Nothing left to match."
            cols={[
              { key: 'date', label: 'Date', value: (x) => x.date ?? '' },
              { key: 'kind', label: 'Kind', value: (x) => (x.kind === 'invoice' ? 'Invoice' : 'Bill') },
              { key: 'number', label: 'Number', value: (x) => x.number },
              { key: 'party', label: 'Customer / vendor', value: (x) => x.party },
              { key: 'ref', label: 'Reference', value: (x) => x.reference },
              { key: 'inr', label: 'Before tax (INR)', num: true, value: (x) => x.inr, render: (x) => (x.currency === 'INR' ? fmtInr(x.inr) : `${amountIn(x.currency, x.sub_total ?? x.total, 0)} · ${fmtInr(x.inr)}`) },
              { key: 'status', label: 'Status', value: (x) => docStatusLabel(x.status) },
              { key: 'why', label: 'Why', value: (x) => matchLabel(x) },
              { key: 'act', label: 'Booking', value: () => '', render: (x) => <PickCell doc={x} onPick={pick} /> },
            ]} />
        </Panel>
      )}
    </div>
  )
}

/** Link a document to one of its possible bookings, to a booking typed by its number, or mark it as not a booking document. */
function PickCell({ doc, onPick }: { doc: BooksDoc; onPick: (d: BooksDoc, ff: string | null, notBooking?: boolean) => Promise<void> }) {
  const [ref, setRef] = useState('')
  const [msg, setMsg] = useState('')
  const byRef = async () => {
    const r = ref.trim().toUpperCase()
    if (!r) return
    const { data } = await supabase.from('ff_shipments').select('id').eq('ref', r).is('deleted_at', null).maybeSingle()
    if (!data) { setMsg('No booking with that number.'); return }
    setMsg(''); await onPick(doc, (data as { id: string }).id)
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {doc.candidates.map((c) => (
        <button key={c.id} type="button" className="rounded-btn border border-border px-2 py-0.5 text-[12px] hover:bg-surface-head" title={c.customer ?? ''} onClick={() => void onPick(doc, c.id)}>{c.ref}</button>
      ))}
      <input aria-label="Booking number" placeholder="RKSF…" value={ref} onChange={(e) => setRef(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void byRef() }} className={`${sel} w-36`} />
      <button type="button" className="rounded-btn border border-border px-2 py-0.5 text-[12px] hover:bg-surface-head" onClick={() => void byRef()}>Link</button>
      <button type="button" className="text-[12px] text-text-muted hover:underline" onClick={() => void onPick(doc, null, true)}>Not a booking document</button>
      {msg && <span className="text-[12px] text-danger">{msg}</span>}
    </div>
  )
}
