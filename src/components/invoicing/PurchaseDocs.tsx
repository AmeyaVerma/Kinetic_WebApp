import { askForSale } from '../finance/SaleDuePrompt'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Paperclip } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyKind } from '../../lib/company'
import { fmtDate } from '../../lib/dates'
import { Button } from '../ui/Button'
import { cash, ZohoPayPicker } from './ZohoPayPicker'
import { Link } from 'react-router-dom'
import { LineInvoiceForm } from './LineInvoiceForm'
import { EMPTY_FORM, formNotes, formOf, formProblem, todayIndia, invoiceWarnings, rateWarnings, readInvoiceFile, readMissing, saveDetails, type InvoiceForm } from '../../lib/lineInvoiceRead'
import type { LineCharge, LineInvoice } from '../../lib/lineInvoice'
import { NV_COST_TYPES, NV_COST_WORD, costTypeOf, type NvCostType } from '../../lib/nvCostType'
import { useFeature } from '../../lib/features'
import { useAccess } from '../../lib/access'
import { mayAddLate } from '../../lib/bookingLock'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { RecordHistory } from '../admin/RecordHistory'

/**
 * The vendor's invoice kept with a sales invoice (Siddharth, 23 Dec, SQL 2850): uploaded on the sales invoice, listed under the booking's
 * purchases once the proforma is approved (SQL 2870), then linked to its payment in the Zoho bank feed and, if wanted, to the Zoho bill. The file
 * is no cost by itself; the linked Zoho bill carries the amount. The database decides who may
 * upload, open and link: staff without payables access see that a file is there, not the file.
 * 24 Dec (SQL 3050): the file is read when it is chosen (number, dates, amounts, charges, BL, containers); the person checks it and uploads.
 */
interface ZohoBill { id: string; number?: string | null; party?: string | null; date?: string | null; status?: string | null; currency?: string | null; total?: number | string | null; booking?: string | null }
export type PurchaseKind = 'freight' | 'local' | 'other' | NvCostType
export const KIND_WORD: Record<PurchaseKind, string> = { ...NV_COST_WORD, freight: 'Line freight', local: 'Line local', other: 'Purchase' }
/** On an NVOCC booking at Kinetic an invoice says what it is for (SQL 3660); one bill over several bookings goes through Port invoices. */
const NvTypes = () => <>{NV_COST_TYPES.map((k) => <option key={k} value={k}>{NV_COST_WORD[k]}</option>)}</>
interface DocInvoice { date: string | null; due: string | null; currency: string | null; taxable: number | null; gst: number | null; total: number | null; checked_by: string | null; bl: string | null; boxes: string[] | null; charges: LineCharge[] | null }
export interface PurchaseDoc { id: string; /** F61: the invoice this is a second copy of (SQL 3363); a copy is never counted */ same_as?: string | null; /** what the invoice itself says; read: a reading was tried */ inv?: DocInvoice | null; read?: boolean; may_edit?: boolean; /** Admins: the line's freight differs from the buy */ buy_note?: string | null; /** a rate higher than before, a new charge, or more containers than booked (SQL 3090) */ rate_notes?: string[] | null; kind?: PurchaseKind; /** every sales invoice that covers it (SQL 2920) */ sales?: { id: string; ref: string; confirmed: boolean }[]; booking_ref?: string | null; /** Kinetic: the bookings a port invoice is split over (SQL 4027) */ port_refs?: string | null; ff_id?: string | null; invoice_id: string | null; invoice_ref: string | null; file_name: string; path: string | null; vendor: string | null; vendor_invoice_no: string | null; by: string; at: string; may_remove: boolean; zoho: ZohoBill | null; confirmed: boolean; paid: boolean; payments: { id: string; date: string; amount: number; payee: string | null; reference: string | null }[] }
interface Lists { may_add: boolean; may_link: boolean; may_pay: boolean; docs: PurchaseDoc[] }

const TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const CHANGED = 'purchase-docs-changed'
const box = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-[16px] text-heading md:text-[13px]'
const amount = (b: ZohoBill) => (b.total == null ? '' : `${b.currency ?? 'INR'} ${Number(b.total).toLocaleString(b.currency === 'USD' ? 'en-US' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)

/** Purchase files of a booking, of one sales invoice, or of the whole company (all); with none of them, only what this person may do. Null while loading. */
type Where = { ffId?: string | null; bookingId?: string | null; invoiceId?: string | null; all?: boolean }
export const usePurchaseDocs = (where: Where): Lists | null => usePurchaseRead(where).lists
/** `failed`: the last read did not work; what was read before for the same booking stays. */
export function usePurchaseRead(where: Where): { lists: Lists | null; failed: boolean; again: () => Promise<void> } {
  const { ffId, bookingId, invoiceId, all } = where, of = `${ffId}|${bookingId}|${invoiceId}|${all}`
  const [got, setGot] = useState<{ of: string; lists: Lists | null; failed: boolean }>({ of, lists: null, failed: false })
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('purchase_docs_list', { p_ff: ffId ?? null, p_booking: ffId ? null : bookingId ?? null, p_invoice: invoiceId ?? null, p_all: !!all })
    setGot((o) => ({ of, lists: error ? (o.of === of ? o.lists : null) : (data as Lists), failed: !!error }))
    if (!error) void readMissing((data as Lists).docs, () => window.dispatchEvent(new Event(CHANGED)))
  }, [ffId, bookingId, invoiceId, all, of])
  useEffect(() => {
    void load()
    const again = () => void load()
    window.addEventListener(CHANGED, again)
    return () => window.removeEventListener(CHANGED, again)
  }, [load])
  return { lists: got.of === of ? got.lists : null, failed: got.of === of && got.failed, again: load }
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

/** A chosen file with what was read from it. `set`: the person chose the type, so the reading leaves it. */
interface Picked { key: string; file: File; kind: PurchaseKind; set?: boolean; state: 'reading' | 'done'; read: LineInvoice | null; form: InvoiceForm; warnings: string[] }
/** invoiceId: the sales invoice this sits on (its own files only); without it every file of the booking. */
export function PurchaseDocs({ ffId, bookingId, bookingRef, invoiceId, onlyInvoice = false, saveFirst, pending, forInvoices, onClose, closed = false }: { /** the booking is closed for this person (SQL 4027): a line invoice only from Accounts, and no sales invoice is offered */ closed?: boolean; /** the booking's own number: set where the pop-up may ask for its sales invoice */ bookingRef?: string; /** the booking's + Add > Purchase: upload only, for one of these sales invoices or none */ forInvoices?: { id: string; label: string }[]; onClose?: () => void; /** on a draft that is not saved yet: saves it and gives its id */ saveFirst?: () => Promise<string | null>; /** set while a file is chosen but not uploaded, so sending for approval uploads it too */ pending?: RefObject<((invoiceId: string) => Promise<boolean>) | null>; ffId?: string | null; bookingId?: string | null; invoiceId?: string | null; /** on a sales invoice: show and add for that invoice */ onlyInvoice?: boolean }) {
  // with a booking or without one, a sales invoice reads its own files by its id
  const lists = usePurchaseDocs(onlyInvoice ? { invoiceId } : { ffId, bookingId })
  const [files, setFiles] = useState<Picked[]>([])
  const [busy, setBusy] = useState(false)
  const { said: msg, setSaid: setMsg, run } = usePurchaseRun()
  const co = useCompanyKind(), rks = useFeature('purchase_once') // RKS always; Kinetic by its switch (SQL 3660)
  const nv = rks && co !== 'rks' && !!bookingId && !ffId
  const access = useAccess(), noLine = closed && !mayAddLate('LINE_LOCAL_INV', access.can('acc.receipts.use'))
  const [target, setTarget] = useState(forInvoices?.length === 1 ? forInvoices[0].id : '')
  const pick = useRef<HTMLInputElement>(null)
  const uploadRef = useRef<(id?: string) => Promise<boolean>>(async () => true)
  const waiting = files.length > 0
  useEffect(() => {
    if (pending) pending.current = waiting ? (id) => uploadRef.current(id) : null
    return () => { if (pending) pending.current = null }
  }, [pending, waiting])
  if (!lists || (!lists.may_add && !lists.docs.length)) return null
  const docs = onlyInvoice ? lists.docs : []
  const freightIn = !onlyInvoice && lists.docs.some((d) => d.kind === 'freight')
  const changed = () => window.dispatchEvent(new Event(CHANGED))
  const drop = () => { setFiles([]); if (pick.current) pick.current.value = '' }

  const choose = (list: File[]) => {
    setMsg(null)
    const bad = list.find((f) => !TYPES.includes(f.type)) ? 'Only a PDF, JPG or PNG can be uploaded.' : list.find((f) => f.size > 15 * 1024 * 1024) ? 'A file can be at most 15 MB.' : ''
    if (bad) { drop(); return setMsg({ ok: false, text: bad }) }
    const start: PurchaseKind = nv || noLine ? 'other' : ffId || bookingId ? 'local' : 'other'
    const rows = list.map((file, i): Picked => ({ key: `${Date.now()}-${i}`, file, kind: start, state: 'reading', read: null, form: EMPTY_FORM, warnings: [] }))
    setFiles(rows)
    void (async () => {
      for (const row of rows) {
        const read = await readInvoiceFile(row.file, row.file.name)
        const warnings = read ? await invoiceWarnings({ ffId, bookingId }, read.no ?? '', read) : []
        if (read) warnings.push(...await rateWarnings({ ffId, bookingId }, read))
        patch(row.key, (x) => ({ ...x, state: 'done', read, warnings, form: read ? formOf(read) : x.form, kind: x.set || noLine ? x.kind : nv ? costTypeOf(read) ?? x.kind : start === 'other' ? (rks && onlyInvoice && read?.vendor && read.kind ? read.kind : x.kind) : read?.kind === 'freight' && !freightIn ? 'freight' : x.kind }))
      }
    })()
  }
  const patch = (key: string, f: (x: Picked) => Picked) => setFiles((all) => all.map((x) => (x.key === key ? f(x) : x)))
  // a number typed by hand is checked too
  const recheck = async (x: Picked) => { const w = [...await invoiceWarnings({ ffId, bookingId }, x.form.no, x.read), ...(x.read ? await rateWarnings({ ffId, bookingId }, x.read, x.form.vendor) : [])]; patch(x.key, (y) => ({ ...y, warnings: w })) }
  const oneOnly = files.filter((x) => x.kind === 'freight').length > 1
  const reading = files.some((x) => x.state === 'reading'), bad = files.find((x) => formProblem(x.form))
  const upload = async (given?: string): Promise<boolean> => {
    if (!files.length) return true
    if (oneOnly) { setMsg({ ok: false, text: 'Only one line freight invoice is allowed on a booking. Change the type of the others.' }); return false }
    if (bad) { setMsg({ ok: false, text: `${bad.file.name}: ${formProblem(bad.form)}` }); return false }
    setBusy(true); setMsg(null)
    const forInvoice = onlyInvoice ? given ?? invoiceId ?? (await saveFirst?.()) ?? null : target || null
    if (onlyInvoice && !forInvoice) { setBusy(false); setMsg({ ok: false, text: 'The draft could not be saved, so the file is not uploaded. See the message at the top.' }); return false }
    let notKept = ''
    const typedHere = !(ffId || bookingId) && onlyInvoice && rks
    for (const [n, { file, kind, form, read, state }] of files.entries()) {
      const line = nv || !!(ffId || bookingId) && kind !== 'other', vendor = form.vendor.trim()
      const path = `${useAuthStore.getState().activeCompanyId}/purchase-bills/${ffId ?? bookingId ?? 'no-booking'}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120)}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: file.type, upsert: false })
      const theirNo = form.no.trim() || null
      const res = up.error ? { data: null, error: up.error } : await (line && !ffId // a Kinetic NVOCC booking (SQL 2970)
        ? supabase.rpc('kl_line_invoice_add', { p_booking: bookingId, p_kind: kind, p_path: path, p_file_name: file.name, p_vendor: vendor || null, p_vendor_no: theirNo, p_invoice: forInvoice })
        : line
        ? supabase.rpc('line_invoice_add', { p_ff: ffId, p_kind: kind, p_path: path, p_file_name: file.name, p_size: file.size, p_type: file.type, p_vendor: vendor || null, p_vendor_no: theirNo, p_invoice: forInvoice })
        : supabase.rpc('purchase_doc_add', { p_invoice: forInvoice, p_ff: ffId ?? null, p_booking: ffId ? null : bookingId ?? null, p_path: path, p_file_name: file.name, p_vendor: vendor || null, p_vendor_no: theirNo }))
      const error = res.error
      if (error) { setBusy(false); setFiles(files.slice(n)); changed(); setMsg({ ok: false, text: `${n ? `${n} of ${files.length} uploaded. ` : ''}${file.name}: ${error.message}` }); return false }
      if (state === 'done' && res.data) { const d = await saveDetails(String(res.data), form, read, !!form.total.trim()); if (d.error) notKept = ` The details of ${file.name} were not kept: ${d.error.message}` }
      // F83 (SQL 3312): opened without its booking here, but the sales invoice has one: the file goes onto its Lifecycle step
      if (typedHere && kind !== 'other' && res.data) { const k = await supabase.rpc('purchase_doc_set_kind', { p_doc: String(res.data), p_kind: kind }); if (k.error) notKept += ` ${file.name} is kept as a plain purchase: ${k.error.message}` }
    }
    const many = files.length > 1, locals = ffId || bookingId ? files.filter((x) => x.kind === 'local' || (nv && x.kind !== 'slot' && x.kind !== 'other')).length : 0
    setBusy(false); drop()
    if (locals && !forInvoice && !closed && bookingRef !== undefined) askForSale({ ffId: ffId ?? undefined, bookingId: bookingId ?? undefined, bookingRef, kind: 'local', files: locals, vendor: nv })
    setMsg({ ok: true, text: `${many ? `${files.length} files uploaded` : 'Uploaded'}. ${forInvoice ? 'The approvers see it beside the proforma; it is linked to the sales invoice once approved.' : closed ? 'It is in the list below. The booking stays closed: if the customer is to be billed for it, ask an Admin to open it.' : 'It is in the list below, and its sales invoice shows as yet to be made.'}${notKept}` }); changed()
    return true
  }
  uploadRef.current = upload
  return (
    <section className="space-y-3 rounded-card border border-line bg-surface p-4" aria-label="Purchase invoices" data-testid="purchase-docs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">{forInvoices ? 'Add purchase invoices' : 'Purchase invoices with this sales invoice'}</h3>
        <span className="flex items-center gap-2">{lists.may_add && !waiting && (onlyInvoice && !invoiceId && !saveFirst
          ? <span className="text-xs text-muted">Save the draft first, then add the purchase invoice.</span>
          : <Button size="sm" variant="secondary" data-testid="purchase-doc-upload" onClick={() => pick.current?.click()}>{onlyInvoice ? 'Upload a new one' : 'Choose files'}</Button>)}{onClose && <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}</span>
        <input ref={pick} type="file" multiple accept={TYPES.join(',')} className="hidden" aria-label="Purchase invoice files" onChange={(e) => choose(Array.from(e.target.files ?? []))} />
      </div>
      {nv && !waiting && <p className="text-[13px] text-muted">Slot, terminal, haulage, depot and repair invoices: as many as you receive, several at once. One bill for several bookings: <Link className="font-semibold text-link hover:underline" to="/port-invoices?new=1&for=haulage">split it over them</Link>.</p>}
      {!nv && forInvoices && !waiting && (ffId || bookingId) && <p className="text-[13px] text-muted">Line local invoices: as many as you receive, several at once. Line freight invoice: one per booking{freightIn ? ', already in' : ''}.</p>}
      {noLine && <p className="text-[13px] text-wa">This booking is closed: a line invoice is added by Accounts or an Admin. A bill of another vendor can be added here.</p>}
      {waiting && (
        <div className="space-y-2 rounded-btn border border-line bg-surface-2/50 p-3">
          <ul className="divide-y divide-line">{files.map((x) => (
            <li key={x.key} className="space-y-2.5 py-3 first:pt-0" data-testid="purchase-file">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
                <span className="flex min-w-0 max-w-full items-center gap-1.5 font-medium text-heading"><Paperclip size={14} className="shrink-0" aria-hidden="true" /><span className="truncate">{x.file.name}</span></span>
                <span role="status" className="text-xs text-muted">{x.state === 'reading' ? 'Reading the invoice…' : x.read ? 'Filled from the invoice. Check it before you upload.' : 'Nothing could be read. Type the details if you want them here.'}</span>
                {(ffId || bookingId || (rks && onlyInvoice)) && <select value={x.kind} onChange={(e) => patch(x.key, (y) => ({ ...y, kind: e.target.value as PurchaseKind, set: true }))} aria-label={`Type of ${x.file.name}`} data-testid="purchase-kind" className={`${box} md:ml-auto`}>
                  {nv ? <NvTypes /> : <><option value="local" disabled={noLine}>Line local invoice</option><option value="freight" disabled={freightIn || noLine}>Line freight invoice{freightIn ? ' (already in)' : ''}</option><option value="other">Other vendor</option></>}
                </select>}
                {files.length > 1 && <button type="button" className="text-xs text-muted hover:underline" aria-label={`Leave out ${x.file.name}`} onClick={() => setFiles(files.filter((y) => y.key !== x.key))}>Leave out</button>}
              </div>
              {x.state === 'done' && <div onBlur={(e) => { if ((e.target as HTMLElement).getAttribute('aria-label') === 'Invoice no.') void recheck(x) }}><LineInvoiceForm value={x.form} read={x.read} warnings={x.read?.kind === 'freight' && x.kind === 'local' ? [freightIn ? 'This is an ocean freight invoice, and the booking already has its line freight invoice.' : 'This is an ocean freight invoice, but the type says local.', ...x.warnings] : x.warnings} vendorHint={(ffId || bookingId) && (nv ? x.kind === 'slot' : x.kind !== 'other') ? 'The booking’s line' : 'Optional'} onChange={(form) => patch(x.key, (y) => ({ ...y, form }))} /></div>}
            </li>))}</ul>
          <div className="flex flex-wrap items-center gap-2">
            {forInvoices && <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="For which sales invoice" className={box}><option value="">Sales invoice not made yet</option>{forInvoices.map((i) => <option key={i.id} value={i.id}>For {i.label}</option>)}</select>}
            <Button size="sm" disabled={busy || reading || oneOnly} why={oneOnly ? 'Only one line freight invoice per booking' : reading ? 'The invoice is still being read' : undefined} data-testid="purchase-doc-save" onClick={() => void upload()}>{busy ? 'Uploading…' : reading ? 'Reading…' : `${files.length > 1 ? `Upload ${files.length} files` : 'Upload'}${files.some((x) => x.warnings.length || (x.state === 'done' && formNotes(x.form, x.read).length)) ? ' anyway' : ''}`}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={drop}>Cancel</Button>
          </div>
        </div>
      )}
      {onlyInvoice && lists.may_add && <PurchasePick invoiceId={invoiceId ?? null} ffId={ffId ?? null} bookingId={bookingId ?? null} saveFirst={saveFirst} say={setMsg} />}
      {forInvoices ? null : docs.length === 0 ? <p className="text-[13px] text-muted">None on this sales invoice yet. It is optional; the approvers see them beside the proforma.</p> : (
        <ul className="divide-y divide-line">
          {docs.map((d) => <PurchaseRow key={d.id} d={d} forInvoice={invoiceId} mayLink={lists.may_link} mayPay={lists.may_pay} run={run} onError={(text) => setMsg({ ok: false, text })} />)}
        </ul>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-[13px] ${msg.ok ? 'text-ok' : 'text-er'}`}>{msg.text}</p>}
    </section>
  )
}

interface PickRow { id: string; kind: PurchaseKind; name: string; vendor: string | null; at: string; by: string; on: boolean; others: string[] }
/** The purchases already on the booking (the line's freight and local invoices first): tick one or many for this sales invoice (Siddharth, 23 Dec). */
function PurchasePick({ invoiceId, ffId, bookingId, saveFirst, say }: { invoiceId: string | null; ffId: string | null; bookingId: string | null; saveFirst?: () => Promise<string | null>; say: (m: Said) => void }) {
  const [rows, setRows] = useState<PickRow[]>([])
  const [busy, setBusy] = useState('')
  useEffect(() => {
    let live = true
    const read = () => void Promise.resolve(supabase.rpc('purchase_pick_list', { p_invoice: invoiceId, p_ff: ffId, p_booking: ffId ? null : bookingId })).then(({ data, error }) => { if (live) setRows(error ? [] : ((data as PickRow[] | null) ?? [])) })
    read()
    window.addEventListener(CHANGED, read)
    return () => { live = false; window.removeEventListener(CHANGED, read) }
  }, [invoiceId, ffId, bookingId])
  if (!rows.length) return null
  const set = async (r: PickRow, on: boolean) => {
    setBusy(r.id); say(null)
    const id = invoiceId ?? (await saveFirst?.()) ?? null
    if (!id) { setBusy(''); return say({ ok: false, text: 'The draft could not be saved, so nothing was chosen. See the message at the top.' }) }
    const { data, error } = await supabase.rpc('purchase_pick_set', { p_doc: r.id, p_invoice: id, p_on: on })
    setBusy('')
    say(error ? { ok: false, text: error.message } : { ok: true, text: String(data) })
    window.dispatchEvent(new Event(CHANGED))
  }
  return (
    <fieldset className="rounded-btn border border-line p-3" data-testid="purchase-pick">
      <legend className="px-1 text-xs font-semibold text-heading">Choose from the purchase invoices already uploaded{ffId || bookingId ? ' on this booking' : ''}</legend>
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.id}><label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-[13px]">
            <input type="checkbox" checked={r.on} disabled={!!busy} onChange={(e) => void set(r, e.target.checked)} className="h-4 w-4 shrink-0 accent-primary" />
            <span className="min-w-0"><b className="font-semibold text-heading">{KIND_WORD[r.kind]}</b> · {r.name}<span className="block text-xs text-muted">{[r.vendor, `uploaded ${fmtDate(r.at)} by ${r.by}`, r.others.length ? `also on ${r.others.join(', ')}` : ''].filter(Boolean).join(' · ')}</span></span>
          </label></li>
        ))}
      </ul>
    </fieldset>
  )
}

const formRead: LineInvoice = { vendor: null, no: null, date: null, due: null, currency: null, taxable: null, gst: null, total: null, bl: null, boxes: [], charges: [], kind: null }
const inv2 = (n: number | null | undefined, cur?: string | null) => (n == null ? '—' : `${cur && cur !== 'INR' ? `${cur} ` : ''}${Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
/** siddharth, 30 Dec: the uploaded photo or PDF itself beside its details, to check one against the other. It is the same file as on the booking's documents. */
function PurchaseFile({ path, name, onOpen }: { path: string; name: string; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void supabase.storage.from('ff-doc-files').createSignedUrl(path, 900).then(({ data }) => { if (live) setUrl(data?.signedUrl ?? null) }, () => { if (live) setUrl(null) })
    return () => { live = false }
  }, [path])
  const photo = /\.(jpe?g|png|webp|gif)$/i.test(path) || /\.(jpe?g|png|webp|gif)$/i.test(name), pdf = /\.pdf$/i.test(path) || /\.pdf$/i.test(name)
  return (
    <figure className="min-w-0" data-testid="purchase-file">
      <figcaption className="mb-1 flex items-baseline justify-between gap-2 text-[12px] text-muted"><span className="min-w-0 truncate" title={name}>{name}</span><button type="button" className="shrink-0 font-semibold text-link hover:underline" onClick={onOpen}>Open</button></figcaption>
      {url === undefined ? <p className="text-[12px] text-muted">Loading the file…</p>
        : url === null ? <p className="text-[12px] text-er">The file could not be shown.</p>
        : photo ? <button type="button" className="block w-full" onClick={onOpen} aria-label={`Open ${name}`}><img src={url} alt={`Purchase invoice ${name}`} className="max-h-[26rem] w-full rounded-btn border border-line bg-white object-contain" /></button>
        : pdf ? <iframe src={`${url}#toolbar=0&view=FitH`} title={`Purchase invoice ${name}`} className="h-[26rem] w-full rounded-btn border border-line bg-white max-md:hidden" />
        : <p className="text-[12px] text-muted">Press Open to see this file.</p>}
    </figure>
  )
}
/** One purchase file. `table`: as a row of the booking's invoice list, connected to its sales invoice; else a line on the sales invoice. */
export function PurchaseRow({ d, forInvoice, mayLink, mayPay, run, onError, table }: { d: PurchaseDoc; /** shown on this sales invoice: whether it is linked yet is read for this one */ forInvoice?: string | null; mayLink: boolean; mayPay: boolean; run: Run; onError: (t: string) => void; table?: { docsCol: boolean; under: boolean; onSales?: (id: string) => (() => void) | undefined; /** Invoicing > Purchases: name the booking */ booking?: boolean; /** connect to sales invoices, one or many */ connect?: boolean } }) {
  const [q, setQ] = useState<string | null>(null)
  const [bills, setBills] = useState<ZohoBill[] | null>(null)
  const [sure, setSure] = useState(false)
  const [paying, setPaying] = useState(false)
  const [joining, setJoining] = useState(false)
  const [edit, setEdit] = useState<InvoiceForm | null>(null)
  const [hist, setHist] = useState(false)
  const admin = useIsAdminView(), histOn = useFeature('money_history'), mayHist = admin && histOn // SQL 3668: Admins only
  const typed = useFeature('purchase_once'), co = useCompanyKind()
  const nvDoc = typed && co !== 'rks' && !d.ff_id && !!d.booking_ref
  const untyped = !nvDoc && !!d.ff_id && (d.kind ?? 'other') === 'other' // kept without its type: it can still be given one
  const [kind, setKind] = useState<PurchaseKind>(d.kind ?? 'other')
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
  const sales = d.sales ?? (d.invoice_id ? [{ id: d.invoice_id, ref: d.invoice_ref ?? '', confirmed: d.confirmed }] : [])
  const here = forInvoice ? sales.find((x) => x.id === forInvoice) : undefined
  const status = d.same_as ? <span className="whitespace-nowrap rounded-badge bg-chip-customs-bg px-2 py-0.5 text-[12px] font-semibold text-chip-customs-fg" title="The same invoice is already on this booking. This copy is not counted anywhere and can be removed." data-testid="second-copy">Second copy of {d.same_as}</span>
    : !d.confirmed || (here && !here.confirmed) ? <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[12px] text-muted">{d.confirmed ? 'Linked once approved' : 'Joins purchases once approved'}</span>
    : d.paid ? <span className="rounded-badge bg-oks px-2 py-0.5 text-[12px] font-semibold text-ok">Payment linked</span>
      : <span className="rounded-badge bg-ers whitespace-nowrap px-2 py-0.5 text-[12px] font-semibold text-er">Payment to be linked</span>
  const editing = () => { setKind(d.kind ?? 'other'); setEdit(edit ? null : formOf({ ...d.inv, vendor: d.vendor, no: d.vendor_invoice_no })) }
  const unchecked = d.inv?.total != null && !d.inv.checked_by
  const actions = <>
          {d.may_edit && <button type="button" className={link} data-testid="purchase-details" aria-expanded={!!edit} onClick={editing}>{edit ? 'Close' : unchecked ? 'Check details' : 'Details'}</button>}
          {mayPay && d.confirmed && <button type="button" className={link} data-testid="purchase-pay-link" aria-expanded={paying} onClick={() => { setPaying(!paying); setQ(null); setJoining(false) }}>{paying ? 'Close' : d.paid ? 'Link another payment' : 'Link Zoho payment'}</button>}
          {d.zoho && <span className="rounded-badge bg-oks px-2 py-0.5 text-[12px] font-semibold text-ok">Zoho bill {d.zoho.number ?? 'linked'}{amount(d.zoho) ? ` · ${amount(d.zoho)}` : ''}</span>}
          {mayLink && d.confirmed && (d.zoho ? <button type="button" className={link} onClick={() => void run(supabase.rpc('purchase_doc_link', { p_doc: d.id, p_zoho_id: null }), 'Unlinked.')}>Unlink bill</button>
            : <button type="button" className={link} data-testid="purchase-doc-link" aria-expanded={q !== null} onClick={() => { setBills(null); setPaying(false); setJoining(false); setQ(q === null ? '' : null) }}>{q === null ? 'Link Zoho bill' : 'Close'}</button>)}
          {table?.connect && d.confirmed && <button type="button" className={link} data-testid="purchase-connect" aria-expanded={joining} onClick={() => { setJoining(!joining); setPaying(false); setQ(null) }}>{joining ? 'Close' : sales.length ? 'Connect another sale' : 'Connect sales invoice'}</button>}
          {mayHist && <button type="button" className={link} data-testid="purchase-history" aria-expanded={hist} onClick={() => setHist(!hist)}>{hist ? 'Close history' : 'History'}</button>}
          {/* on a sales invoice a purchase of the booking is unticked, not deleted */}
          {d.may_remove && !(forInvoice && d.confirmed) && (sure
            ? <span className="flex items-center gap-2"><button type="button" className="font-semibold text-er hover:underline" onClick={() => void run(supabase.rpc('purchase_doc_remove', { p_doc: d.id }), 'Removed.')}>Remove it</button><button type="button" className="text-muted hover:underline" onClick={() => setSure(false)}>Keep</button></span>
            : <button type="button" className="text-muted hover:text-er hover:underline" onClick={() => setSure(true)}>Remove</button>)}
  </>
  const details = d.payments.length > 0 || paying || joining || edit || hist || d.buy_note || d.rate_notes?.length || (q !== null && !d.zoho) ? <>
      {d.buy_note && <p className="mt-1.5 text-[13px] font-medium text-er" data-testid="purchase-buy-note">{d.buy_note}</p>}
      {d.rate_notes?.map((t) => <p key={t} className="mt-1.5 break-words text-[13px] font-medium text-er" data-testid="purchase-rate-note">{t}</p>)}
      {edit && (
        <div className={`mt-2 rounded-btn border border-line bg-surface-2/50 p-3 ${d.path ? 'grid gap-4 lg:grid-cols-2' : ''}`}>
          {d.path && <PurchaseFile path={d.path} name={d.file_name} onOpen={() => void open()} />}
          <div className="min-w-0 space-y-2.5">
          <LineInvoiceForm value={edit} onChange={setEdit} read={d.inv ? { ...formRead, bl: d.inv.bl, boxes: d.inv.boxes ?? [], charges: d.inv.charges ?? [] } : null} />
          {nvDoc && <label className="block w-44"><span className="mb-1 block text-[12px] text-muted">What it is for</span><select value={kind} onChange={(e) => setKind(e.target.value as PurchaseKind)} className={`w-full ${box}`} data-testid="purchase-cost-type"><NvTypes /></select></label>}
          {untyped && <label className="block w-44"><span className="mb-1 block text-[12px] text-muted">Freight or local</span><select value={kind} onChange={(e) => setKind(e.target.value as PurchaseKind)} className={`w-full ${box}`} data-testid="purchase-type"><option value="other">Other vendor</option><option value="freight">Line freight</option><option value="local">Line local</option></select></label>}
          <Button size="sm" disabled={!!formProblem(edit)} onClick={async () => { if ((nvDoc || untyped) && kind !== (d.kind ?? 'other') && !(await run(supabase.rpc('purchase_doc_set_kind', { p_doc: d.id, p_kind: kind }), 'Type saved.'))) return; if (await run(saveDetails(d.id, edit, null, true), 'Details saved.')) setEdit(null) }}>Save details</Button>
          </div>
        </div>
      )}
      {d.payments.length > 0 && (
        <ul className="mt-1.5 space-y-1 pl-5 text-xs text-muted">
          {d.payments.map((p) => <li key={p.id}>Paid <b className="font-semibold tabular-nums text-heading">{cash(p.amount)}</b> on {fmtDate(p.date)}{p.payee ? ` to ${p.payee}` : ''}{p.reference ? ` · ${p.reference}` : ''}{mayPay && <button type="button" className="ml-2 font-semibold text-link hover:underline" onClick={() => void run(supabase.rpc('bank_unlink', { p_link: p.id, p_reason: 'Unlinked from the purchase invoice' }).then(({ error }) => ({ error })), 'Payment unlinked.')}>Unlink</button>}</li>)}
        </ul>
      )}
      {hist && <div className={`mt-2 rounded-btn border border-line px-3 py-2 ${co === 'rks' ? '' : 'max-md:sticky max-md:left-0 max-md:w-[calc(100vw-7.75rem)]'}`}>{/* the wide list scrolls sideways on a phone: the history stays in view */}<RecordHistory table="sales_purchase_docs" recordId={d.id} /></div>}
      {joining && <SalesPicker d={d} run={run} onError={onError} onDone={() => setJoining(false)} />}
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
    const total = d.zoho?.total != null ? amount(d.zoho).replace(/^INR /, '') : inv2(d.inv?.total, d.inv?.currency)
    return (
      <>
        <tr className={details ? '' : 'border-b border-line'} data-testid="purchase-row">
          <td className="px-3 py-2.5"><span className="whitespace-nowrap rounded-badge bg-ins px-2 py-0.5 text-[10px] font-bold text-in">{table.under && <span aria-hidden="true">↳ </span>}{KIND_WORD[d.kind ?? 'other'].toUpperCase()}</span></td>
          <td className={cell}>{file}{sales.map((x) => { const go = table.onSales?.(x.id); return <span key={x.id} className="block text-xs text-muted">for {go ? <button type="button" className={link} title="Open the sales invoice" onClick={go}>{x.ref}</button> : x.ref}{x.confirmed ? '' : ' · linked once approved'}{table.connect && d.confirmed && <button type="button" className="ml-1.5 hover:underline" title={`Disconnect from ${x.ref}`} aria-label={`Disconnect from ${x.ref}`} onClick={() => void run(supabase.rpc('purchase_pick_set', { p_doc: d.id, p_invoice: x.id, p_on: false }), 'Disconnected.')}>×</button>}</span> })}{!sales.length && d.confirmed && <span className="block text-xs text-er">No sales invoice connected</span>}{table.booking && <span className="block text-xs text-muted">{d.booking_ref ?? d.port_refs ?? 'No booking'}</span>}</td>
          <td className={cell} title={d.inv?.date ? `Invoice date. Uploaded ${fmtDate(d.at)}` : 'The day it was uploaded'}>{fmtDate(d.inv?.date ?? d.at)}{d.inv?.date && d.inv.date > todayIndia() ? <span className="block text-[11px] text-wa">in the future</span> : !d.inv?.date && <span className="block text-[11px] text-muted">uploaded</span>}</td>
          <td className={cell}>{d.vendor ?? d.zoho?.party ?? '—'}</td>
          <td className={`${cell} text-right font-mono`}>{inv2(d.inv?.taxable, d.inv?.currency)}</td><td className={`${cell} text-right font-mono`}>{inv2(d.inv?.gst, d.inv?.currency)}</td>
          <td className={`${cell} text-right font-mono`} title={d.zoho?.total != null ? 'From the linked Zoho bill' : d.inv?.total != null ? 'From the invoice itself' : 'Shows once it is read or a Zoho bill is linked'}>{total}{d.zoho?.total == null && unchecked && <span className="block font-sans text-[11px] text-muted">not checked</span>}</td>
          <td className={cell}>{status}</td>
          {table.docsCol && <td className={cell}><span className="text-muted">—</span></td>}
          <td className={cell}><span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 [&_button]:text-left">{actions}</span></td>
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
          <p className="text-xs text-muted">{[KIND_WORD[d.kind ?? 'other'], d.vendor, d.vendor_invoice_no && d.path && d.file_name, d.inv?.total != null && `${d.inv.currency === 'INR' || !d.inv.currency ? '₹' : ''}${inv2(d.inv.total, d.inv.currency)}${unchecked ? ' (not checked)' : ''}`, `${d.by}, ${fmtDate(d.at)}`].filter(Boolean).join(' · ')}</p>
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
          {rows.filter((r) => !d.sales?.some((x) => x.id === r.id)).map((r) => <li key={r.id}><button type="button" className="w-full px-1 py-2 text-left hover:bg-hov" onClick={async () => { if (await run(supabase.rpc('purchase_pick_set', { p_doc: d.id, p_invoice: r.id, p_on: true }), 'Connected.')) onDone() }}>
            <b className="font-semibold text-heading">{r.ref}</b> · {r.party ?? 'Customer'}<span className="block text-xs text-muted">{[r.kind, r.date && fmtDate(r.date), r.booking ?? 'no booking'].filter(Boolean).join(' · ')}</span>
          </button></li>)}
        </ul>
      )}
    </div>
  )
}
