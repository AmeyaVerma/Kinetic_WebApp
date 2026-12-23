import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Paperclip } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { Button } from '../ui/Button'

/**
 * The vendor's invoice kept with a sales invoice (Siddharth, 23 Dec, SQL 2850): uploaded on the sales invoice, listed under the booking's
 * purchases, linked to the Zoho bill later. The file is no cost by itself; the linked Zoho bill carries the amount. The database decides who may
 * upload, open and link: staff without payables access see that a file is there, not the file.
 */
interface ZohoBill { id: string; number?: string | null; party?: string | null; date?: string | null; status?: string | null; currency?: string | null; total?: number | string | null; booking?: string | null }
export interface PurchaseDoc { id: string; invoice_id: string | null; invoice_ref: string | null; file_name: string; path: string | null; vendor: string | null; vendor_invoice_no: string | null; by: string; at: string; may_remove: boolean; zoho: ZohoBill | null }
interface Lists { may_add: boolean; may_link: boolean; docs: PurchaseDoc[] }

const TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const CHANGED = 'purchase-docs-changed'
const box = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-[16px] text-heading md:text-[13px]'
const amount = (b: ZohoBill) => (b.total == null ? '' : `${b.currency ?? 'INR'} ${Number(b.total).toLocaleString(b.currency === 'USD' ? 'en-US' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

/** The booking's purchase files; null while loading, or where the database has no such list. */
export function usePurchaseDocs(where: { ffId?: string | null; bookingId?: string | null }) {
  const { ffId, bookingId } = where
  const [lists, setLists] = useState<Lists | null>(null)
  const load = useCallback(async () => {
    if (!ffId && !bookingId) { setLists(null); return }
    const { data, error } = await supabase.rpc('purchase_docs_list', { p_ff: ffId ?? null, p_booking: ffId ? null : bookingId ?? null })
    setLists(error ? null : (data as Lists))
  }, [ffId, bookingId])
  useEffect(() => {
    void load()
    const again = () => void load()
    window.addEventListener(CHANGED, again)
    return () => window.removeEventListener(CHANGED, again)
  }, [load])
  return lists
}

/** invoiceId: the sales invoice this sits on (its own files only); without it every file of the booking. */
export function PurchaseDocs({ ffId, bookingId, invoiceId, onlyInvoice = false, saveFirst, pending }: { /** on a draft that is not saved yet: saves it and gives its id */ saveFirst?: () => Promise<string | null>; /** set while a file is chosen but not uploaded, so sending for approval uploads it too */ pending?: RefObject<((invoiceId: string) => Promise<boolean>) | null>; ffId?: string | null; bookingId?: string | null; invoiceId?: string | null; /** on a sales invoice: show and add for that invoice */ onlyInvoice?: boolean }) {
  const lists = usePurchaseDocs({ ffId, bookingId })
  const [file, setFile] = useState<File | null>(null)
  const [vendor, setVendor] = useState('')
  const [no, setNo] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const pick = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<(id?: string) => Promise<boolean>>(async () => true)
  useEffect(() => {
    if (pending) pending.current = file ? (id) => uploadRef.current(id) : null
    return () => { if (pending) pending.current = null }
  }, [pending, file])
  if (!lists || (!lists.may_add && !lists.docs.length)) return null
  const docs = onlyInvoice ? lists.docs.filter((d) => d.invoice_id === invoiceId) : lists.docs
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
    const forInvoice = onlyInvoice ? given ?? invoiceId ?? (await saveFirst?.()) ?? null : null
    if (onlyInvoice && !forInvoice) { setBusy(false); setMsg({ ok: false, text: 'The draft could not be saved, so the file is not uploaded. See the message at the top.' }); return false }
    const path = `${useAuthStore.getState().activeCompanyId}/purchase-bills/${ffId ?? bookingId}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120)}`
    const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
    const error = up.error ?? (await supabase.rpc('purchase_doc_add', { p_invoice: forInvoice, p_ff: ffId ?? null, p_booking: ffId ? null : bookingId ?? null, p_path: path, p_file_name: file.name, p_vendor: vendor || null, p_vendor_no: no || null })).error
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return false }
    drop(); setMsg({ ok: true, text: 'Uploaded. The approvers see it beside the proforma, and it is under this booking’s purchases.' }); changed()
    return true
  }
  uploadRef.current = upload
  const run = async (p: PromiseLike<{ data?: unknown; error: { message: string } | null }>, ok: string) => {
    const { data, error } = await p
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: typeof data === 'string' && data ? data : ok })
    if (!error) changed()
    return !error
  }

  return (
    <section className="space-y-3 rounded-card border border-line bg-surface p-4" aria-label="Purchase invoices" data-testid="purchase-docs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">Purchase invoices{docs.length ? ` (${docs.length})` : ''}</h3>
        {lists.may_add && !file && (onlyInvoice && !invoiceId && !saveFirst
          ? <span className="text-xs text-muted">Save the draft first, then upload the purchase invoice.</span>
          : <Button size="sm" variant="secondary" data-testid="purchase-doc-upload" onClick={() => pick.current?.click()}>Upload purchase invoice</Button>)}
        <input ref={pick} type="file" accept={TYPES.join(',')} className="hidden" aria-label="Purchase invoice file" onChange={(e) => choose(e.target.files?.[0] ?? null)} />
      </div>
      {file && (
        <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/50 p-3">
          <span className="flex min-w-0 max-w-full items-center gap-1.5 text-[13px] font-medium text-heading"><Paperclip size={14} className="shrink-0" aria-hidden="true" /><span className="truncate">{file.name}</span></span>
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor (optional)" aria-label="Vendor" className={box} />
          <input value={no} onChange={(e) => setNo(e.target.value)} placeholder="Their invoice no. (optional)" aria-label="Vendor invoice number" className={box} />
          <Button size="sm" disabled={busy} data-testid="purchase-doc-save" onClick={() => void upload()}>{busy ? 'Uploading…' : 'Upload'}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={drop}>Cancel</Button>
        </div>
      )}
      {docs.length === 0 ? <p className="text-[13px] text-muted">{onlyInvoice ? 'No purchase invoice with this sales invoice yet.' : 'No purchase invoice uploaded on this booking yet.'}</p> : (
        <ul className="divide-y divide-line">
          {docs.map((d) => <Row key={d.id} d={d} mayLink={lists.may_link} showInvoice={!onlyInvoice} run={run} onError={(text) => setMsg({ ok: false, text })} />)}
        </ul>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-[13px] ${msg.ok ? 'text-ok' : 'text-er'}`}>{msg.text}</p>}
    </section>
  )
}

function Row({ d, mayLink, showInvoice, run, onError }: { d: PurchaseDoc; mayLink: boolean; showInvoice: boolean; run: (p: PromiseLike<{ data?: unknown; error: { message: string } | null }>, ok: string) => Promise<boolean>; onError: (t: string) => void }) {
  const [q, setQ] = useState<string | null>(null)
  const [bills, setBills] = useState<ZohoBill[] | null>(null)
  const [sure, setSure] = useState(false)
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
  return (
    <li className="py-2.5 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-medium text-heading"><Paperclip size={14} className="shrink-0" aria-hidden="true" />{d.path ? <button type="button" className={`min-w-0 truncate ${link}`} onClick={() => void open()}>{d.file_name}</button> : <span>{d.file_name}</span>}</p>
          <p className="text-xs text-muted">{[d.vendor, d.vendor_invoice_no && `no. ${d.vendor_invoice_no}`, showInvoice && d.invoice_ref && `with ${d.invoice_ref}`, `${d.by}, ${fmtDate(d.at)}`].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {d.zoho ? <span className="rounded-badge bg-oks px-2 py-0.5 text-[12px] font-semibold text-ok">Zoho bill {d.zoho.number ?? 'linked'}{amount(d.zoho) ? ` · ${amount(d.zoho)}` : ''}</span>
            : <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[12px] text-muted">Not linked to Zoho</span>}
          {mayLink && (d.zoho ? <button type="button" className={link} onClick={() => void run(supabase.rpc('purchase_doc_link', { p_doc: d.id, p_zoho_id: null }), 'Unlinked.')}>Unlink</button>
            : <button type="button" className={link} data-testid="purchase-doc-link" aria-expanded={q !== null} onClick={() => { setBills(null); setQ(q === null ? '' : null) }}>{q === null ? 'Link to Zoho purchase' : 'Close'}</button>)}
          {d.may_remove && (sure
            ? <span className="flex items-center gap-2"><button type="button" className="font-semibold text-er hover:underline" onClick={() => void run(supabase.rpc('purchase_doc_remove', { p_doc: d.id }), 'Removed.')}>Remove it</button><button type="button" className="text-muted hover:underline" onClick={() => setSure(false)}>Keep</button></span>
            : <button type="button" className="text-muted hover:text-er hover:underline" onClick={() => setSure(true)}>Remove</button>)}
        </div>
      </div>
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
    </li>
  )
}
