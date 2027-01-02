import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { useFfKind } from '../../lib/company'
import { fmtDate } from '../../lib/dates'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Modal } from '../ui/Modal'
import { Loading } from '../ui/Loading'
import { ReadFailed } from '../ui/ReadFailed'
import { InvoiceEditor, type DocType, type InvoiceRow } from './InvoiceEditor'
import { useCompanyKind } from '../../lib/company'
import { freightBilled } from './InvoicingPanel'
import { sellLines } from './useFreightOnInvoice'
import { BookingPick, bookingById, type PickedBooking } from './BookingPick'
import { PurchaseDocs, PurchaseRow, usePurchaseRead, usePurchaseRun } from './PurchaseDocs'
import { AgentDebitNoteDialog } from '../soa/AgentDebitNote'
import { useIsAdmin } from '../finance/shared'
import { useBackState } from '../../lib/backState'

/** What is open on the Invoicing page: an invoice by id, or a new one. */
export interface OpenInvoice { id: string | null; docType: DocType; against?: InvoiceRow | null }

/** Invoicing > + New (Siddharth, 23 Dec): a sales invoice, purchase, debit or credit note, with a booking or without one. */
export function NewInvoiceButton({ onOpen, onPurchase, onNote }: { onOpen: (o: OpenInvoice) => void; onPurchase: () => void; /** a debit note to an agent may have been made */ onNote?: () => void }) {
  const access = useAccess()
  const rks = useFfKind() === 'rks'
  const [menu, setMenu] = useState(false)
  const [note, setNote] = useState<'debit_note' | 'credit_note' | null>(null)
  const admin = useIsAdmin(), ours = useFfKind() !== 'fedrex' // the agent SOA is for Admins of RKS and Kinetic
  const [agentNote, setAgentNote] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setMenu(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [menu])
  const sale = access.can('acc.invoice.create.use') || access.can('rb.invoicing.use')
  const notes = access.can('acc.invoice.credit_debit_note.use')
  const items = [
    ...(sale ? [['sales', rks ? 'Proforma' : 'Sales Invoice', rks ? 'Goes for approval; the tax invoice follows once it is paid' : 'Starts as a proforma'], ['purchase', 'Purchase', 'Upload the vendor’s invoice']] : []),
    ...(notes ? [['debit_note', 'Debit Note', 'Further charges against a tax invoice'], ['credit_note', 'Credit Note', 'Reduce or cancel a tax invoice']] : []),
    ...(admin && ours ? [['agent_note', 'Agent Debit Note', 'No tax invoice. Set off in the agent’s SOA']] : []),
  ] as ['sales' | 'purchase' | 'debit_note' | 'credit_note' | 'agent_note', string, string][]
  if (!items.length) return null
  return (
    <div ref={wrap} className="relative max-md:static">{/* on a phone the menu takes the width of the row: beside a button at the right edge it ran off the screen */}
      <Button data-testid="invoicing-new" aria-expanded={menu} onClick={() => setMenu(!menu)}>+ New ▾</Button>
      {menu && (
        <div role="menu" className="absolute z-30 mt-1 w-64 text-left max-md:inset-x-0 max-md:w-auto md:right-0 rounded-btn border border-line bg-surface p-1 shadow-lg">
          {items.map(([k, t, s]) => <button key={k} type="button" role="menuitem" className="!block w-full whitespace-normal rounded-btn px-3 py-2 text-left hover:bg-hov" onClick={() => {
            setMenu(false)
            if (k === 'agent_note') setAgentNote(true); else if (k === 'purchase') onPurchase(); else if (k === 'sales') onOpen({ id: null, docType: 'sales' }); else setNote(k)
          }}><b className="block text-[13px] font-semibold text-heading">{t}</b><span className="text-xs text-muted">{s}</span></button>)}
        </div>
      )}
      {agentNote && <AgentDebitNoteDialog onClose={() => { setAgentNote(false); onNote?.() }} />}
      <AgainstPicker kind={note} onClose={() => setNote(null)} onPick={(inv) => { const k = note!; setNote(null); onOpen({ id: null, docType: k, against: inv }) }} />
    </div>
  )
}

/** A debit or credit note is always raised against a created Tax Invoice; the invoice may or may not have a booking. */
function AgainstPicker({ kind, onClose, onPick }: { kind: 'debit_note' | 'credit_note' | null; onClose: () => void; onPick: (i: InvoiceRow) => void }) {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<InvoiceRow[] | null>(null)
  useEffect(() => {
    if (!kind) return
    let live = true
    const term = q.trim().replace(/[%_,()\\]/g, '')
    const t = setTimeout(() => {
      let s = supabase.from('invoices').select('*').eq('type', 'AR').eq('doc_kind', 'Tax Invoice').eq('made_in_erp', true).not('locked_at', 'is', null).neq('status', 'Cancelled')
      if (term) s = s.or(`erp_ref.ilike.%${term}%,invoice_no.ilike.%${term}%,party_name.ilike.%${term}%`)
      void s.order('invoice_date', { ascending: false }).limit(15).then(({ data }) => { if (live) setRows((data as InvoiceRow[]) ?? []) })
    }, term ? 250 : 0)
    return () => { live = false; clearTimeout(t) }
  }, [kind, q])
  return (
    <Modal open={!!kind} onClose={onClose} title={kind === 'debit_note' ? 'Debit note against which tax invoice?' : 'Credit note against which tax invoice?'}>
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search number or party" aria-label="Search tax invoices" className="w-full rounded-input border border-line bg-surface px-3 py-2 text-[16px] text-heading md:text-sm" />
      {rows === null ? <p className="pt-3 text-sm text-muted">Looking…</p> : !rows.length ? <p className="pt-3 text-sm text-muted">No created tax invoice found.</p> : (
        <ul className="mt-2 divide-y divide-line">
          {rows.map((r) => <li key={r.id}><button type="button" className="flex w-full flex-wrap justify-between gap-x-3 px-1 py-2 text-left text-[13px] hover:bg-hov" onClick={() => onPick(r)}>
            <span><b className="font-semibold text-heading">{r.erp_ref ?? r.invoice_no}</b><span className="block text-xs text-muted">{r.party_name} · {fmtDate(r.invoice_date)}</span></span>
            <span className="tabular-nums text-heading">{r.currency} {Number(r.grand_total ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
          </button></li>)}
        </ul>
      )}
    </Modal>
  )
}

/** The ordinary invoice editor, opened from Invoicing. The booking is a choice here; a note takes the booking of its invoice. */
export function InvoiceFromInvoicing({ open, onClose }: { open: OpenInvoice; onClose: () => void }) {
  const [ff, setFf] = useState<PickedBooking | null>(null)
  const [nvocc, setNvocc] = useState<{ id: string; ref: string; party: { id: string | null; name: string } | null } | null>(null)
  const [docType, setDocType] = useState(open.docType)
  const coKind = useCompanyKind()
  const [ready, setReady] = useState(false)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let live = true
    void (async () => {
      type Src = { ff_shipment_id: string | null; booking_id: string | null; doc_kind?: string }
      let src: Src | null = open.against ?? null
      if (open.id) {
        const { data } = await supabase.from('invoices').select('ff_shipment_id, booking_id, doc_kind').eq('id', open.id).maybeSingle()
        src = data as Src | null
        if (!src) { if (live) { setMissing(true); setReady(true) } return }
        if (live) setDocType(src.doc_kind === 'Credit Note' ? 'credit_note' : src.doc_kind === 'Debit Note' ? 'debit_note' : 'sales')
      }
      const b = src?.ff_shipment_id ? await bookingById(src.ff_shipment_id) : null
      const n = src?.booking_id ? (await supabase.from('bookings').select('id, booking_ref, booking_party_id, booking_party_name').eq('id', src.booking_id).maybeSingle()).data as { id: string; booking_ref: string; booking_party_id: string | null; booking_party_name: string | null } | null : null
      if (!live) return
      setFf(b); setNvocc(n ? { id: n.id, ref: n.booking_ref, party: n.booking_party_id || n.booking_party_name ? { id: n.booking_party_id, name: n.booking_party_name ?? '' } : null } : null); setReady(true)
    })()
    return () => { live = false }
  }, [open])
  if (!ready) return <Loading />
  if (missing) return <Card className="space-y-3 p-5"><p className="text-sm text-heading">That invoice does not exist, or you cannot open it.</p><Button size="sm" variant="secondary" onClick={onClose}>Back to Invoicing</Button></Card>
  const choose = async (b: PickedBooking | null) => {
    setFf(b)
    if (!b || open.id) return null
    // as on the booking itself: Ocean Freight as the booking's sell (SQL 4052)
    if (coKind === 'fedrex' || await freightBilled(b.id)) return null // the freight is on an invoice already: this one starts empty, as a local invoice
    const rates = await sellLines(b.id, null, coKind === 'kinetic')
    return rates.length ? rates : null
  }
  return (
    <Card className="space-y-4 p-5">
      <InvoiceEditor invoiceId={open.id} docType={docType} against={open.against} onClose={onClose} booking={nvocc ?? undefined} ff={ff ? { id: ff.id, ref: ff.ref } : undefined}
        lane={ff ?? undefined} prefillParty={ff?.partyId ? { id: ff.partyId, name: ff.customer ?? '' } : nvocc?.party ?? null} pickBooking={docType === 'sales' && !nvocc ? choose : undefined} />
    </Card>
  )
}

/** Invoicing > Purchases: every purchase invoice of the company, on a booking or not, with its sales invoice and its Zoho payment. */
export function PurchasesTab({ adding, onAdding, onSales }: { adding: boolean; onAdding: (v: boolean) => void; onSales: (id: string) => void }) {
  const { lists, failed, again } = usePurchaseRead({ all: true })
  const { said, setSaid, run } = usePurchaseRun()
  const [q, setQ] = useBackState('purchases.q', '')
  const [only, setOnly] = useBackState('purchases.only', false)
  const [ff, setFf] = useState<PickedBooking | null>(null)
  const [sales, setSales] = useState<{ id: string; label: string }[]>([])
  useEffect(() => {
    if (!adding) return
    let live = true
    let s = supabase.from('invoices').select('id, erp_ref, invoice_no, party_name').eq('type', 'AR').eq('made_in_erp', true).neq('doc_kind', 'Credit Note').not('status', 'in', '(Cancelled,Void)')
    s = ff ? s.eq('ff_shipment_id', ff.id) : s.is('ff_shipment_id', null).is('booking_id', null)
    void s.order('created_at', { ascending: false }).limit(50).then(({ data }) => { if (live) setSales(((data ?? []) as { id: string; erp_ref: string | null; invoice_no: string | null; party_name: string | null }[]).map((i) => ({ id: i.id, label: `${i.erp_ref ?? i.invoice_no}${i.party_name ? `, ${i.party_name}` : ''}` }))) })
    return () => { live = false }
  }, [adding, ff])
  if (!lists) return failed ? <Card><ReadFailed what="The purchases" again={again} /></Card> : <Loading />
  const all = lists.docs.filter((d) => d.confirmed)
  const waiting = lists.docs.length - all.length
  const toLink = all.filter((d) => !d.paid).length
  const n = q.trim().toLowerCase()
  const shown = all.filter((d) => (!only || !d.paid) && (!n || [d.vendor, d.vendor_invoice_no, d.file_name, ...(d.sales ?? []).map((x) => x.ref), d.booking_ref, d.port_refs].some((v) => (v ?? '').toLowerCase().includes(n))))
  return (
    <div className="space-y-4">
      {adding && lists.may_add && (
        <div className="space-y-2">
          <div className="max-w-sm"><span className="mb-1 block text-xs font-medium text-muted">Booking (optional)</span><BookingPick value={ff} onChange={setFf} className="rounded-input border border-line bg-surface px-3 py-2 text-[16px] text-heading md:text-[13px]" /></div>
          <PurchaseDocs key={ff?.id ?? 'none'} ffId={ff?.id} bookingRef={ff?.ref ?? ''} forInvoices={sales} onClose={() => { setFf(null); onAdding(false) }} />
        </div>
      )}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search vendor, number, sales invoice or booking" aria-label="Search purchases" className="min-w-[14rem] flex-1 rounded-input border border-border bg-surface px-3 py-1.5 text-[16px] text-text md:text-xs" />
          <label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} className="accent-acc" />Payment to be linked ({toLink})</label>
          {lists.may_add && !adding && <Button size="sm" variant="secondary" onClick={() => onAdding(true)}>+ Purchase</Button>}
        </div>
        {failed && <div className="px-4 pt-3"><ReadFailed old what="The purchases" again={again} /></div>}
        {said && <p role={said.ok ? 'status' : 'alert'} className={`px-4 pt-3 text-[13px] ${said.ok ? 'text-ok' : 'text-er'}`}>{said.text}</p>}
        {!shown.length ? <p className="px-5 py-10 text-center text-sm text-muted">{all.length ? 'No purchase matches.' : 'No purchase invoices yet.'}</p> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">{['Type', 'Reference', 'Date', 'Party', 'Taxable', 'Tax', 'Total', 'Status', 'Actions'].map((h) => <th key={h} className={`px-3 py-2 font-medium ${['Taxable', 'Tax', 'Total'].includes(h) ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
            <tbody>{shown.map((d) => <PurchaseRow key={d.id} d={d} mayLink={lists.may_link} mayPay={lists.may_pay} run={run} onError={(text) => setSaid({ ok: false, text })}
              table={{ docsCol: false, under: false, booking: true, connect: lists.may_add, onSales: (id) => () => onSales(id) }} />)}</tbody>
          </table></div>
        )}
        {waiting > 0 && <p className="border-t border-border px-4 py-2.5 text-xs text-muted">{waiting} more {waiting === 1 ? 'waits' : 'wait'} with a proforma that is not approved yet.</p>}
      </Card>
    </div>
  )
}
