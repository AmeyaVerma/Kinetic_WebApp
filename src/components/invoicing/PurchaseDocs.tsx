import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Paperclip } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { Button } from '../ui/Button'
import { cash, ZohoPayPicker } from './ZohoPayPicker'

/**
 * The vendor's invoice kept with a sales invoice (Siddharth, 23 Dec, SQL 2850): uploaded on the sales invoice, listed under the booking's
 * purchases once the proforma is approved (SQL 2870), then linked to its payment in the Zoho bank feed and, if wanted, to the Zoho bill. The file
 * is no cost by itself; the linked Zoho bill carries the amount. The database decides who may
 * upload, open and link: staff without payables access see that a file is there, not the file.
 */
interface ZohoBill { id: string; number?: string | null; party?: string | null; date?: string | null; status?: string | null; currency?: string | null; total?: number | string | null; booking?: string | null }
export interface PurchaseDoc { id: string; booking_ref?: string | null; ff_id?: string | null; invoice_id: string | null; invoice_ref: string | null; file_name: string; path: string | null; vendor: string | null; vendor_invoice_no: string | null; by: string; at: string; may_remove: boolean; zoho: ZohoBill | null; confirmed: boolean; paid: boolean; payments: { id: string; date: string; amount: number; payee: string | null; reference: string | null }[] }
interface Lists { may_add: boolean; may_link: boolean; may_pay: boolean; docs: PurchaseDoc[] }

const TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const CHANGED = 'purchase-docs-changed'
const box = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-[16px] text-heading md:text-[13px]'
const amount = (b: ZohoBill) => (b.total == null ? '' : `${b.currency ?? 'INR'} ${Number(b.total).toLocaleString(b.currency === 'USD' ? 'en-US' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

/** Purchase files of a booking, of one sales invoice, or of the whole company (all); with none of them, only what this person may do. Null while loading. */
export function usePurchaseDocs(where: { ffId?: string | null; bookingId?: string | null; invoiceId?: string | null; all?: boolean }) {
  const { ffId, bookingId, invoiceId, all } = where
  const [lists, setLists] = useState<Lists | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('purchase_docs_list', { p_ff: ffId ?? null, p_booking: ffId ? null : bookingId ?? null, p_invoice: invoiceId ?? null, p_all: !!all })
    setLists(error ? null : (data as Lists))
  }, [ffId, bookingId, invoiceId, all])
  useEffect(() => {
    void load()
    const again = () => void load()
    window.addEventListener(CHANGED, again)
    return () => window.removeEventListener(CHANGED, again)
  }, [load])
  return lists
}

type Run = (p: PromiseLike<{ data?: unknown; error: { message: string } | null }>, ok: string) => Promise<boolean>
type Said = { ok: boolean; text: string } | null
/** Runs a change on a purchase file, says how it went, and tells every open list to read again. */
export function usePurchaseRun() {
  const [said, setSaid] = useState<Said>(null)
  const run: Run = async (p, ok) => {
    const { data, error } = await p
    setSaid(error ? { ok: false, text: error.message } : { ok: true, text: typeof data === 'string' && data ? data : ok })
    if (!error) window.dispatchEvent(new Event(CHANGED))
    return !error
  }
  return { said, setSaid, run }
}

/** invoiceId: the sales invoice this sits on (its own files only); without it every file of the booking. */
export function PurchaseDocs({ ffId, bookingId, invoiceId, onlyInvoice = false, saveFirst, pending, forInvoices, onClose }: { /** the booking's + Add > Purchase: upload only, for one of these sales invoices or none */ forInvoices?: { id: string; label: string }[]; onClose?: () => void; /** on a draft that is not saved yet: saves it and gives its id */ saveFirst?: () => Promise<string | null>; /** set while a file is chosen but not uploaded, so sending for approval uploads it too */ pending?: RefObject<((invoiceId: string) => Promise<boolean>) | null>; ffId?: string | null; bookingId?: string | null; invoiceId?: string | null; /** on a sales invoice: show and add for that invoice */ onlyInvoice?: boolean }) {
  // with a booking or without one, a sales invoice reads its own files by its id
  const lists = usePurchaseDocs(onlyInvoice ? { invoiceId } : { ffId, bookingId })
  const [file, setFile] = useState<File | null>(null)
  const [vendor, setVendor] = useState('')
  const [no, setNo] = useState('')
  const [busy, setBusy] = useState(false)
  const { said: msg, setSaid: setMsg, run } = usePurchaseRun()
  const [target, setTarget] = useState(forInvoices?.length === 1 ? forInvoices[0].id : '')
  const pick = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<(id?: string) => Promise<boolean>>(async () => true)
  useEffect(() => {
    if (pending) pending.current = file ? (id) => uploadRef.current(id) : null
    return () => { if (pending) pending.current = null }
  }, [pending, file])
  if (!lists || (!lists.may_add && !lists.docs.length)) return null
  const docs = onlyInvoice ? lists.docs.filter((d) => d.invoice_id === invoiceId) : []
  const changed = () => window.dispatchEvent(new Event(CHANGED))
  const drop = () => { setFile(null); setVendor(''); setNo(''); if (pick.current) pick.current.value = '' }

  const choose = (f: File | null) => {
    setMsg(null)
    if (f && !TYPES.includes(f.type)) { drop(); return setMsg({ ok: false, text: 'Only a PDF, JPG or PNG can be uploaded.' }) }
    if (f && f.size > 20 * 1024 * 1024) { drop(); return setMsg({ ok: false, text: 'The file can be at most 20 MB.' }) }
    setFile(f)
  }
  const upload = async (given?: string): Promise<boolean> => {
    if (!file) return true
    setBusy(true); setMsg(null)
    const forInvoice = onlyInvoice ? given ?? invoiceId ?? (await saveFirst?.()) ?? null : target || null
    if (onlyInvoice && !forInvoice) { setBusy(false); setMsg({ ok: false, text: 'The draft could not be saved, so the file is not uploaded. See the message at the top.' }); return false }
    const path = `${useAuthStore.getState().activeCompanyId}/purchase-bills/${ffId ?? bookingId ?? 'no-booking'}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120)}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
    const error = up.error ?? (await supabase.rpc('purchase_doc_add', { p_invoice: forInvoice, p_ff: ffId ?? null, p_booking: ffId ? null : bookingId ?? null, p_path: path, p_file_name: file.name, p_vendor: vendor || null, p_vendor_no: no || null })).error
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return false }
    drop(); setMsg({ ok: true, text: onlyInvoice ? 'Uploaded. The approvers see it beside the proforma. Once approved, it joins the purchases.' : target ? 'Uploaded. It joins the list below that sales invoice, once its proforma is approved.' : 'Uploaded. It is in the list below.' }); changed()
    return true
  }
  uploadRef.current = upload
  return (
    <section className="space-y-3 rounded-card border border-line bg-surface p-4" aria-label="Purchase invoices" data-testid="purchase-docs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">{forInvoices ? 'Add a purchase invoice' : 'Purchase invoice with this sales invoice'}</h3>
        <span className="flex items-center gap-2">{lists.may_add && !file && (onlyInvoice && !invoiceId && !saveFirst
          ? <span className="text-xs text-muted">Save the draft first, then upload the purchase invoice.</span>
          : <Button size="sm" variant="secondary" data-testid="purchase-doc-upload" onClick={() => pick.current?.click()}>Upload purchase invoice</Button>)}{onClose && <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}</span>
        <input ref={pick} type="file" accept={TYPES.join(',')} className="hidden" aria-label="Purchase invoice file" onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      </div>
      {file && (
        <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/50 p-3">
          <span className="flex min-w-0 max-w-full items-center gap-1.5 text-[13px] font-medium text-heading"><Paperclip size={14} className="shrink-0" aria-hidden="true" /><span className="truncate">{file.name}</span></span>
          {forInvoices && <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="For which sales invoice" className={box}><option value="">Not for one sales invoice</option>{forInvoices.map((i) => <option key={i.id} value={i.id}>For {i.label}</option>)}</select>}
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor (optional)" aria-label="Vendor" className={box} />
          <input value={no} onChange={(e) => setNo(e.target.value)} placeholder="Their invoice no. (optional)" aria-label="Vendor invoice number" className={box} />
          <Button size="sm" disabled={busy} data-testid="purchase-doc-save" onClick={() => void upload()}>{busy ? 'Uploading…' : 'Upload'}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={drop}>Cancel</Button>
        </div>
      )}
      {forInvoices ? null : docs.length === 0 ? <p className="text-[13px] text-muted">None yet. It is optional; the approvers see it beside the proforma.</p> : (
        <ul className="divide-y divide-line">
          {docs.map((d) => <PurchaseRow key={d.id} d={d} mayLink={lists.may_link} mayPay={lists.may_pay} run={run} onError={(text) => setMsg({ ok: false, text })} />)}
        </ul>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-[13px] ${msg.ok ? 'text-ok' : 'text-er'}`}>{msg.text}</p>}
    </section>
  )
}

/** One purchase file. `table`: as a row of the booking's invoice list, connected to its sales invoice; else a line on the sales invoice. */
export function PurchaseRow({ d, mayLink, mayPay, run, onError, table }: { d: PurchaseDoc; mayLink: boolean; mayPay: boolean; run: Run; onError: (t: string) => void; table?: { docsCol: boolean; under: boolean; onSales?: () => void; /** Invoicing > Purchases: name the booking, and connect or disconnect the sales invoice */ booking?: boolean; connect?: boolean } }) {
  const [q, setQ] = useState<string | null>(null)
  const [bills, setBills] = useState<ZohoBill[] | null>(null)
  const [sure, setSure] = useState(false)
  const [paying, setPaying] = useState(false)
  const [joining, setJoining] = useState(false)
  useEffect(() => {
    if (q === null) return
    let live = true
    const t = setTimeout(() => void Promise.resolve(supabase.rpc('purchase_doc_zoho_bills', { p_doc: d.id, p_q: q || null })).then(({ data, error }) => {
      if (!live) return
      if (error) onError(error.message); else setBills((data as ZohoBill[]) ?? [])
    }), q ? 300 : 0)
    return () => { live = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, d.id])
  const open = async () => {
    // the tab opens in the press itself, so a phone does not block it
    const w = window.open('', '_blank')
    const { data, error } = await supabase.storage.from('ff-doc-files').createSignedUrl(d.path!, 120)
    if (error || !data?.signedUrl) { w?.close(); return onError('The file could not be opened.') }
    if (w) { w.opener = null; w.location.href = data.signedUrl } else window.location.href = data.signedUrl
  }
  const link = 'font-semibold text-link hover:underline'
  const file = d.path ? <button type="button" className={`min-w-0 truncate text-left ${link}`} title="Open the purchase invoice" onClick={() => void open()}>{d.vendor_invoice_no || d.file_name}</button> : <span>{d.file_name}</span>
  const status = !d.confirmed ? <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[12px] text-muted">Joins purchases once approved</span>
    : d.paid ? <span className="rounded-badge bg-oks px-2 py-0.5 text-[12px] font-semibold text-ok">Payment linked</span>
      : <span className="rounded-badge bg-ers whitespace-nowrap px-2 py-0.5 text-[12px] font-semibold text-er">Payment to be linked</span>
  const actions = <>
          {mayPay && d.confirmed && <button type="button" className={link} data-testid="purchase-pay-link" aria-expanded={paying} onClick={() => { setPaying(!paying); setQ(null); setJoining(false) }}>{paying ? 'Close' : d.paid ? 'Link another payment' : 'Link Zoho payment'}</button>}
          {d.zoho && <span className="rounded-badge bg-oks px-2 py-0.5 text-[12px] font-semibold text-ok">Zoho bill {d.zoho.number ?? 'linked'}{amount(d.zoho) ? ` · ${amount(d.zoho)}` : ''}</span>}
          {mayLink && d.confirmed && (d.zoho ? <button type="button" className={link} onClick={() => void run(supabase.rpc('purchase_doc_link', { p_doc: d.id, p_zoho_id: null }), 'Unlinked.')}>Unlink bill</button>
            : <button type="button" className={link} data-testid="purchase-doc-link" aria-expanded={q !== null} onClick={() => { setBills(null); setPaying(false); setJoining(false); setQ(q === null ? '' : null) }}>{q === null ? 'Link Zoho bill' : 'Close'}</button>)}
          {table?.connect && d.confirmed && (d.invoice_id ? <button type="button" className="text-muted hover:underline" onClick={() => void run(supabase.rpc('purchase_doc_connect', { p_doc: d.id, p_invoice: null }), 'Disconnected.')}>Disconnect sale</button>
            : <button type="button" className={link} data-testid="purchase-connect" aria-expanded={joining} onClick={() => { setJoining(!joining); setPaying(false); setQ(null) }}>{joining ? 'Close' : 'Connect sales invoice'}</button>)}
          {d.may_remove && (sure
            ? <span className="flex items-center gap-2"><button type="button" className="font-semibold text-er hover:underline" onClick={() => void run(supabase.rpc('purchase_doc_remove', { p_doc: d.id }), 'Removed.')}>Remove it</button><button type="button" className="text-muted hover:underline" onClick={() => setSure(false)}>Keep</button></span>
            : <button type="button" className="text-muted hover:text-er hover:underline" onClick={() => setSure(true)}>Remove</button>)}
  </>
  const details = d.payments.length > 0 || paying || joining || (q !== null && !d.zoho) ? <>
      {d.payments.length > 0 && (
        <ul className="mt-1.5 space-y-1 pl-5 text-xs text-muted">
          {d.payments.map((p) => <li key={p.id}>Paid <b className="font-semibold tabular-nums text-heading">{cash(p.amount)}</b> on {fmtDate(p.date)}{p.payee ? ` to ${p.payee}` : ''}{p.reference ? ` · ${p.reference}` : ''}{mayPay && <button type="button" className="ml-2 font-semibold text-link hover:underline" onClick={() => void run(supabase.rpc('bank_unlink', { p_link: p.id, p_reason: 'Unlinked from the purchase invoice' }).then(({ error }) => ({ error })), 'Payment unlinked.')}>Unlink</button>}</li>)}
        </ul>
      )}
      {joining && !d.invoice_id && <SalesPicker d={d} run={run} onError={onError} onDone={() => setJoining(false)} />}
      {paying && <PayPicker d={d} run={run} onError={onError} onDone={() => setPaying(false)} />}
      {q !== null && !d.zoho && (
        <div className="mt-2 rounded-btn border border-line bg-surface-2/50 p-3">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Zoho purchases by number or vendor" aria-label="Search Zoho purchases" className={`w-full ${box}`} />
          {bills === null ? <p className="pt-2 text-muted">Looking…</p> : !bills.length ? <p className="pt-2 text-muted">No Zoho purchase found. New bills appear here after the next Zoho sync.</p> : (
            <ul className="mt-2 max-h-64 divide-y divide-line overflow-y-auto">
              {bills.map((b) => (
                <li key={b.id}><button type="button" className="flex w-full flex-wrap items-baseline justify-between gap-x-3 px-1 py-2 text-left hover:bg-hov" onClick={async () => { if (await run(supabase.rpc('purchase_doc_link', { p_doc: d.id, p_zoho_id: b.id }), 'Linked.')) setQ(null) }}>
                  <span className="min-w-0"><b className="font-semibold text-heading">{b.number ?? 'No number'}</b> · {b.party ?? 'Vendor'}<span className="block text-xs text-muted">{[b.date && fmtDate(b.date), b.booking ? `on ${b.booking}` : 'no booking yet', b.status].filter(Boolean).join(' · ')}</span></span>
                  <span className="tabular-nums text-heading">{amount(b)}</span>
                </button></li>
              ))}
            </ul>
          )}
        </div>
      )}
  </> : null
  if (table) {
    const cell = 'px-3 py-2.5 text-[13px]'
    const total = d.zoho?.total != null ? amount(d.zoho).replace(/^INR /, '') : '—'
    return (
      <>
        <tr className={details ? '' : 'border-b border-line'} data-testid="purchase-row">
          <td className="px-3 py-2.5"><span className="whitespace-nowrap rounded-badge bg-ins px-2 py-0.5 text-[10px] font-bold text-in">{table.under && <span aria-hidden="true">↳ </span>}PURCHASE</span></td>
          <td className={cell}>{file}{d.invoice_ref && <span className="block text-xs text-muted">for {table.onSales ? <button type="button" className={link} title="Open the sales invoice" onClick={table.onSales}>{d.invoice_ref}</button> : d.invoice_ref}</span>}{table.booking && <span className="block text-xs text-muted">{d.booking_ref ?? 'No booking'}</span>}</td>
          <td className={cell}>{fmtDate(d.at)}</td>
          <td className={cell}>{d.vendor ?? d.zoho?.party ?? '—'}</td>
          <td className={`${cell} text-right`}>—</td><td className={`${cell} text-right`}>—</td>
          <td className={`${cell} text-right font-mono`} title={d.zoho?.total != null ? 'From the linked Zoho bill' : 'Shows once a Zoho bill is linked'}>{total}</td>
          <td className={cell}>{status}</td>
          {table.docsCol && <td className={cell}><span className="text-muted">—</span></td>}
          <td className={cell}><span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">{actions}</span></td>
        </tr>
        {details && <tr className="border-b border-line"><td colSpan={table.docsCol ? 10 : 9} className="px-3 pb-3 text-[13px]">{details}</td></tr>}
      </>
    )
  }
  return (
    <li className="py-2.5 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-medium text-heading"><Paperclip size={14} className="shrink-0" aria-hidden="true" />{file}</p>
          <p className="text-xs text-muted">{[d.vendor, d.vendor_invoice_no && d.path && d.file_name, `${d.by}, ${fmtDate(d.at)}`].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">{status}{actions}</div>
      </div>
      {details}
    </li>
  )
}

/** The payment we made for a purchase invoice, from the Zoho bank feed. */
function PayPicker({ d, run, onError, onDone }: { d: PurchaseDoc; run: Run; onError: (t: string) => void; onDone: () => void }) {
  return <ZohoPayPicker reloadKey={d.id} made forWhat="this purchase invoice" onError={onError} load={(q) => supabase.rpc('purchase_doc_payments', { p_doc: d.id, p_q: q || null })}
    start={(p) => (d.zoho?.total != null && (d.zoho.currency ?? 'INR') === (p.currency || 'INR') ? Math.min(Number(d.zoho.total), Number(p.left)) : Number(p.left))}
    save={async (p, amount) => { const ok = await run(supabase.rpc('purchase_doc_pay', { p_doc: d.id, p_txn: p.id, p_amount: amount }), 'Payment linked.'); if (ok) onDone(); return ok }} />
}

/** The sales invoice a purchase belongs to: of the same booking, or any when the purchase has no booking. */
function SalesPicker({ d, run, onError, onDone }: { d: PurchaseDoc; run: Run; onError: (t: string) => void; onDone: () => void }) {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<{ id: string; ref: string; kind: string; party: string | null; date: string | null; booking: string | null }[] | null>(null)
  useEffect(() => {
    let live = true
    const t = setTimeout(() => void Promise.resolve(supabase.rpc('purchase_doc_sales', { p_doc: d.id, p_q: q || null })).then(({ data, error }) => {
      if (!live) return
      if (error) onError(error.message); else setRows((data as NonNullable<typeof rows>) ?? [])
    }), q ? 300 : 0)
    return () => { live = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, d.id])
  return (
    <div className="mt-2 rounded-btn border border-line bg-surface-2/50 p-3" data-testid="purchase-sales-picker">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sales invoices by number, customer or booking" aria-label="Search sales invoices" className={`w-full ${box}`} />
      {rows === null ? <p className="pt-2 text-muted">Looking…</p> : !rows.length ? <p className="pt-2 text-muted">No sales invoice found{d.booking_ref ? ` on ${d.booking_ref}` : ''}.</p> : (
        <ul className="mt-2 max-h-64 divide-y divide-line overflow-y-auto">
          {rows.map((r) => <li key={r.id}><button type="button" className="w-full px-1 py-2 text-left hover:bg-hov" onClick={async () => { if (await run(supabase.rpc('purchase_doc_connect', { p_doc: d.id, p_invoice: r.id }), 'Connected.')) onDone() }}>
            <b className="font-semibold text-heading">{r.ref}</b> · {r.party ?? 'Customer'}<span className="block text-xs text-muted">{[r.kind, r.date && fmtDate(r.date), r.booking ?? 'no booking'].filter(Boolean).join(' · ')}</span>
          </button></li>)}
        </ul>
      )}
    </div>
  )
}
