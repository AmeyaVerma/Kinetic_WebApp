import { istDay } from '../../lib/dates'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useCallback, useEffect, useState } from 'react'
import { FileText, Upload, Info } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge } from '../ui/Badge'
import { TextInput, Select } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { confirmInCompany } from '../../lib/confirmCompany'
import type { Booking } from '../../lib/types'
import { INVOICE_TONE } from '../../lib/statusTone'
import { openInTab } from '../../lib/openFile'

interface InvoiceRecord {
  id: string
  status?: string | null
  invoice_no: string
  zoho_invoice_id: string | null
  kind: 'freight_and_locals' | 'document' | null
  subtotal: number | string | null
  grand_total?: number | string | null
  total_inr: number | string | null
  fx_rate_used?: number | string | null
  currency: string | null
  party_name: string | null
  pdf_path: string | null
  published_to_portal: boolean
  made_in_erp?: boolean
  doc_kind?: string
  paid_at: string | null
  paid_method: string | null
  paid_reference: string | null
  receipt_name: string | null
  receipt_path: string | null
}

/** A customer's own "I have paid" from the portal (SQL 1202). Staff still check the bank and mark the invoice paid. */
interface CustomerReport { id: string; reported_paid_on: string | null; reported_amount: number | null; reported_reference: string | null; reported_proof_path: string | null }

const KIND_LABEL: Record<string, string> = {
  freight_and_locals: 'Freight and locals',
  document: 'Document',
}

/**
 * The invoices on a booking, as v2 wants them: a RECORD of an invoice raised
 * in Zoho, not an invoicing engine.
 *
 * "Zoho is the books ... The ERP never changes Zoho ... Staff raise the GST
 * invoice in Zoho by hand." So this holds the Zoho number, type, amount,
 * currency, bill-to, the Zoho PDF and a paid state, and does no GST
 * calculation and makes no accounting entry. There is no button here that
 * reaches Zoho, and no token that could.
 *
 * Marking an invoice Paid is a REQUEST that goes to the Approvals queue,
 * because document release depends on it: an Admin or Approver agrees, and
 * approving it is what applies the payment. The page says "waiting for
 * approval" rather than pretending the invoice is already paid.
 *
 * The PDF goes in the private booking-documents bucket. A portal user cannot
 * read it from there yet -- the short-lived download link is not built -- so
 * publishing an invoice makes its record visible to the customer but not its
 * file, and the screen says so.
 */
/** What the records attach to: a booking, or (ff) an RKS freight shipment (REQ-152). */
type InvoiceOwner = Pick<Booking, 'dbId' | 'bookingPartyName'>

import { useCompanyKind, useFfKind, useTicksOn } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { useFeature } from '../../lib/features'
import { ReceiptsDialog, type ReceiptInvoice } from '../invoicing/ReceiptsDialog'
import { MakeReceiptButton } from '../invoicing/MakeReceiptButton'
import { money as fmtMoney } from '../../lib/invoiceCalc'

export function InvoiceRecords({ booking, ff = false, hideAdd = false, oldOnly = false, again = 0, onChanged }: { booking: InvoiceOwner; ff?: boolean; hideAdd?: boolean; /** Kinetic NVOCC: invoices made here are in the Payment table (BookingInvoicingTab), so only the older Zoho records are listed */ oldOnly?: boolean; /** goes up when the invoice list above changed something */ again?: number; /** something changed here */ onChanged?: () => void }) {
  const access = useAccess()
  const mayPublish = !useTicksOn() || access.can('acc.invoice.publish.use') || access.can('acc.invoice.request_release.use') // SQL 3331 (F26) asks for the same
  const [rows, setRows] = useState<InvoiceRecord[]>([])
  const [pending, setPending] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [payFor, setPayFor] = useState<string | null>(null)
  const [changeFor, setChangeFor] = useState<string | null>(null)
  const [releaseFor, setReleaseFor] = useState<string | null>(null)
  const [releaseWhy, setReleaseWhy] = useState('')
  // RKS: an ERP Tax Invoice is paid by receipts (E1.5), not by the older Mark-as-paid approval
  const rks = useFfKind() === 'rks' && ff // KP4: an NVOCC booking's invoices keep Kinetic's own rules
  // F1 (SQL 3520): Kinetic too, NVOCC included. Paid comes from a recorded payment; "Mark as paid" by request is closed there
  const kind = useCompanyKind()
  const rules = useFeature('portal_rules') // freight: from SQL 3830 the portal asks for these too, so we no longer call them paid
  const receipts = kind !== 'fedrex'
  const [bal, setBal] = useState<Map<string, number>>(new Map())
  const [receiptFor, setReceiptFor] = useState<ReceiptInvoice | null>(null)

  const dbId = booking.dbId
  const [reported, setReported] = useState<Map<string, CustomerReport>>(new Map())

  const load = useCallback(async () => {
    if (!dbId) return
    setLoading(true)
    const [inv, pend] = await Promise.all([
      supabase
        .from('invoices')
        .select(
          'id, invoice_no, zoho_invoice_id, kind, subtotal, grand_total, total_inr, fx_rate_used, currency, party_name, pdf_path, published_to_portal, made_in_erp, doc_kind, status, paid_at, paid_method, paid_reference, receipt_name, receipt_path',
        )
        .eq(ff ? 'ff_shipment_id' : 'booking_id', dbId)
        .order('created_at', { ascending: false }),
      supabase
        .from('approvals')
        .select('entity_id')
        .eq('entity_type', 'mark_as_paid')
        .eq('status', 'Pending'),
    ])
    // Invoices made in the ERP appear here once they are Tax Invoices (payment, receipt and portal); drafts and notes live in the Invoicing panel.
    // RKS (BUG-2): an issued Debit Note shows here too, so a receipt can be recorded on it (it blocks closing until paid).
    const issuedDn = (r: InvoiceRecord) => receipts && r.doc_kind === 'Debit Note' && !['Draft', 'Cancelled', 'Void'].includes(String(r.status ?? ''))
    const shownRows = ((inv.data as InvoiceRecord[]) ?? []).filter((r) => !r.made_in_erp || (!oldOnly && (r.doc_kind === 'Tax Invoice' || issuedDn(r))))
    setRows(shownRows)
    const ids = receipts ? shownRows.filter((r) => r.made_in_erp && (r.doc_kind === 'Tax Invoice' || issuedDn(r))).map((r) => r.id) : []
    if (ids.length) {
      const { data: b } = await supabase.rpc('invoice_balances', { p_ids: ids })
      setBal(new Map(((b as { invoice_id: string; balance: number }[]) ?? []).map((x) => [x.invoice_id, Number(x.balance)])))
    } else setBal(new Map())
    setPending(new Set(((pend.data as { entity_id: string }[]) ?? []).map((p) => p.entity_id)))
    // Portal 1202: what the customer reported paying, read apart so this list still loads before 1202 is applied.
    const unpaidIds = shownRows.filter((r) => !r.paid_at).map((r) => r.id)
    if (unpaidIds.length) {
      const { data: rep, error: repErr } = await supabase.from('invoices')
        .select('id, reported_paid_on, reported_amount, reported_reference, reported_proof_path').in('id', unpaidIds).not('reported_at', 'is', null)
      setReported(repErr ? new Map() : new Map(((rep as CustomerReport[]) ?? []).map((x) => [x.id, x])))
    } else setReported(new Map())
    setLoading(false)
  }, [dbId, !!ff, receipts, oldOnly])

  useEffect(() => {
    void load()
  }, [load, again])

  const run = async (fn: () => PromiseLike<{ error: { message: string } | null }>, ok?: string) => {
    setError(null)
    setNote(null)
    const { error: err } = await fn()
    if (err) {
      setError(err.message)
      return false
    }
    if (ok) setNote(ok)
    await load(); onChanged?.()
    return true
  }

  const openPdf = async (path: string) => {
    const ok = await openInTab(async () => (await supabase.storage.from('booking-documents').createSignedUrl(path, 60)).data?.signedUrl)
    if (!ok) setError('Could not open that PDF.')
  }

  if (!dbId) return null
  if (hideAdd && !loading && rows.length === 0) return null

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-[15px] font-semibold">
            <FileText size={16} className="text-primary" /> {oldOnly ? 'Older invoices' : hideAdd ? 'Payment, receipts and portal' : 'Invoice records'}
          </h3>
          <p className="mt-1 max-w-2xl text-xs text-muted">
            {/* M5 (Siddharth 184): on RKS release and mark paid apply at once (0839) */}
            {oldOnly ? 'Zoho records from before the ERP. They count as paid.' : hideAdd ? `${kind === 'kinetic' ? 'Record a payment' : `Mark an invoice paid${rks ? '' : ' (an Admin or Approver confirms)'}`}, attach the receipt and publish it to the customer portal. Created Tax Invoices and the older Zoho records appear here.` : 'The invoices for this booking. Each is raised in Zoho by hand; this holds its record and the Zoho PDF. Nothing here calculates GST or posts to Zoho.'}
          </p>
        </div>
        {!hideAdd && (
          <Button size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}>
            {adding ? 'Close' : 'Add invoice record'}
          </Button>
        )}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {note && <p className="text-sm text-primary">{note}</p>}
      {releaseFor && error?.includes('credit hold') && (
        <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2/60 p-3">
          <input value={releaseWhy} onChange={(e) => setReleaseWhy(e.target.value)} placeholder="Why should this invoice be released?" className="min-w-[16rem] flex-1 rounded-input border border-line bg-surface px-3 py-2 text-xs" />
          <Button
            size="sm"
            disabled={!releaseWhy.trim()}
            className="disabled:opacity-50"
            onClick={async () => {
              const ok = await run(() => supabase.rpc('request_invoice_release', { p_invoice: releaseFor, p_reason: releaseWhy }), rks ? 'Released to the customer. Recorded in Approvals (no approval needed on RKS).' : 'Release sent to an Admin or Approver. It is published once they approve.')
              if (ok) { setReleaseFor(null); setReleaseWhy('') }
            }}
          >
            {rks ? 'Release' : 'Request release'}
          </Button>
        </div>
      )}

      {adding && (
        <AddRecord
          booking={booking}
          ff={ff}
          onDone={async (message) => {
            setAdding(false)
            setNote(message)
            await load(); onChanged?.()
          }}
          onError={setError}
        />
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              <th className="px-3 py-2 font-medium">Zoho no.</th>
              <th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Amount</th>
              <th className="px-3 py-2 font-medium">Bill-to</th>
              <th className="px-3 py-2 font-medium">PDF</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const waiting = pending.has(r.id)
              return (
                <tr key={r.id} className="border-b border-line align-top last:border-0">
                  <td className="px-3 py-2.5">
                    <p className="font-mono text-xs">{r.zoho_invoice_id ?? '—'}</p>
                    <p className="text-[10px] text-muted">ERP ref {r.invoice_no}</p>
                  </td>
                  <td className="px-3 py-2.5 text-xs">{r.kind ? KIND_LABEL[r.kind] : '—'}</td>
                  <td className="px-3 py-2.5 font-mono text-xs">
                    {r.currency === 'USD' ? '$' : '₹'}
                    {/* the invoice total including tax, in the invoice's currency (the pre-tax subtotal is not what is owed) */}
                    {Number(r.grand_total ?? r.total_inr ?? r.subtotal ?? 0).toLocaleString('en-IN')}
                    {r.currency !== 'INR' && (
                      <span className="block text-[10px] text-muted">
                        {r.fx_rate_used ? `≈ ₹${Number(r.total_inr ?? 0).toLocaleString('en-IN')} at ${Number(r.fx_rate_used)}` : 'no rate entered for the day'}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-xs">{r.party_name ?? '—'}</td>
                  <td className="px-3 py-2.5 text-xs">
                    {r.pdf_path ? (
                      <button className="text-link hover:underline" onClick={() => void openPdf(r.pdf_path!)}>
                        View
                      </button>
                    ) : (
                      <span className="text-muted">none</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {r.paid_at ? (
                        <Badge tone={INVOICE_TONE.Paid} label={`Paid · ${r.paid_method ?? ''}`} />
                      ) : waiting ? (
                        <Badge tone={INVOICE_TONE['Payment awaiting approval']} label="Payment awaiting approval" />
                      ) : kind === 'kinetic' && !(ff && rules) && !r.made_in_erp ? (
                        <Badge tone="neutral" label="Old invoice, counts as paid" />
                      ) : (
                        <Badge tone={INVOICE_TONE.Unpaid} label="Unpaid" />
                      )}
                      {bal.has(r.id) && (bal.get(r.id) as number) > 0.005 && (
                        <Badge tone={INVOICE_TONE.Unpaid} label={`Balance ${r.currency} ${fmtMoney(bal.get(r.id) as number)}`} />
                      )}
                      <Badge
                        tone={r.published_to_portal ? 'info' : 'neutral'}
                        label={oldOnly ? (r.published_to_portal ? 'Sent to customer' : 'Not sent') : r.published_to_portal ? 'On portal' : 'Not on portal'}
                      />
                    </div>
                    {!r.paid_at && reported.has(r.id) && <CustomerReportLine rep={reported.get(r.id) as CustomerReport} currency={r.currency ?? 'INR'} onError={setError} />}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {!r.published_to_portal && mayPublish && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const ok = await run(() => supabase.rpc('publish_invoice', { p_invoice: r.id }), oldOnly ? 'Sent. The customer sees it on the portal now.' : 'Published to the portal.')
                            if (!ok) setReleaseFor(r.id)
                          }}
                        >
                          {oldOnly ? 'Send to customer' : 'Publish to portal'}
                        </Button>
                      )}
                      {r.paid_at && (
                        <ReceiptAttach
                          invoiceId={r.id}
                          bookingDbId={dbId}
                          current={r.receipt_name}
                          onDone={async () => {
                            setNote('Receipt attached. The customer can download it.')
                            await load(); onChanged?.()
                          }}
                          onError={setError}
                        />
                      )}
                      {bal.has(r.id) && (
                        <Button size="sm" variant="secondary" onClick={() => setReceiptFor({ id: r.id, ref: r.invoice_no ?? r.id, currency: r.currency ?? 'INR', total: Number(r.grand_total ?? r.total_inr ?? 0), party: r.party_name })}>
                          {kind === 'rks' || (ff && rules) ? 'Receipts' : (bal.get(r.id) as number) > 0.005 ? 'Record payment' : 'Payments'}
                        </Button>
                      )}
                      <MakeReceiptButton invoiceId={r.id} docKind={r.doc_kind} status={r.status} />
                      {kind !== 'kinetic' && !r.paid_at && !waiting && !bal.has(r.id) && (
                        <Button size="sm" variant="ghost" onClick={() => setPayFor(payFor === r.id ? null : r.id)}>
                          Mark as paid
                        </Button>
                      )}
                      {!r.made_in_erp && (
                        <Button size="sm" variant="ghost" onClick={() => setChangeFor(changeFor === r.id ? null : r.id)}>
                          Request change
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
            {!loading && rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-8 text-center text-sm text-muted">
                  No invoice recorded yet. Raise it in Zoho, then add its record here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {changeFor && (
        <ChangeRequest
          invoice={rows.find((r) => r.id === changeFor)!}
          onCancel={() => setChangeFor(null)}
          onDone={() => {
            setChangeFor(null)
            setNote('Change requested. The invoice record stays as it is until an Admin or Approver approves it in Approvals.')
          }}
          onError={setError}
        />
      )}

      {payFor && (
        <MarkPaid
          invoice={rows.find((r) => r.id === payFor)!}
          bookingDbId={dbId}
          direct={!!rks}
          onCancel={() => setPayFor(null)}
          onDone={async () => {
            setPayFor(null)
            setNote(rks ? 'Payment recorded. The invoice is Paid.' : 'Payment recorded. It is waiting for an Admin or Approver to agree, and the invoice stays Unpaid until then.')
            await load(); onChanged?.()
          }}
          onError={setError}
        />
      )}

      {receiptFor && <ReceiptsDialog invoice={receiptFor} onClose={() => setReceiptFor(null)} onChanged={() => { void load(); onChanged?.() }} />}

      {!oldOnly && <p className="flex items-start gap-1.5 text-[11px] text-muted">
        <Info size={12} className="mt-0.5 shrink-0" />
        Publishing shows the invoice record to the customer. Its PDF stays in private storage and
        is not downloadable from the portal yet.
      </p>}
    </Card>
  )
}

function AddRecord({
  booking,
  ff,
  onDone,
  onError,
}: {
  booking: InvoiceOwner
  ff: boolean
  onDone: (message: string) => Promise<void>
  onError: (m: string | null) => void
}) {
  const [kind, setKind] = useState<'freight_and_locals' | 'document'>('freight_and_locals')
  const [zoho, setZoho] = useState('')
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR')
  const [billTo, setBillTo] = useState(booking.bookingPartyName ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    onError(null)
    if (!confirmInCompany('This invoice record')) return
    setSaving(true)
    let pdfPath: string | null = null
    if (file) {
      // Folder one is the booking id, which is what the bucket's policies key on.
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      pdfPath = `${booking.dbId}/invoices/${Date.now()}_${safe}`
      const { error: upErr } = await supabase.storage
        .from('booking-documents')
        .upload(pdfPath, file, { contentType: file.type || 'application/pdf' })
      if (upErr) {
        setSaving(false)
        onError(upErr.message)
        return
      }
    }
    const { data, error: err } = await supabase.rpc(ff ? 'create_ff_invoice_record' : 'create_invoice_record', {
      ...(ff ? { p_ff: booking.dbId } : { p_booking: booking.dbId }),
      p_kind: kind,
      p_zoho_no: zoho,
      p_amount: Number(amount),
      p_currency: currency,
      p_bill_to: billTo,
      p_pdf_path: pdfPath,
    })
    setSaving(false)
    if (err) {
      // Do not leave an orphan file behind a record that was refused.
      if (pdfPath) await supabase.storage.from('booking-documents').remove([pdfPath])
      onError(err.message)
      return
    }
    await onDone(`Recorded as ${data as string}.`)
  }

  return (
    <div className="grid gap-3 rounded-btn border border-line bg-surface-2/40 p-3 sm:grid-cols-2 lg:grid-cols-3">
      <label className="text-xs text-muted">
        Type
        <Select className="mt-1" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="freight_and_locals">Freight and locals</option>
          <option value="document">Document</option>
        </Select>
      </label>
      <label className="text-xs text-muted">
        Zoho invoice number
        <TextInput className="mt-1" value={zoho} onChange={(e) => setZoho(e.target.value)} placeholder="As shown in Zoho" />
      </label>
      <label className="text-xs text-muted">
        Bill-to
        <TextInput className="mt-1" value={billTo} onChange={(e) => setBillTo(e.target.value)} />
      </label>
      <label className="text-xs text-muted">
        Amount
        <TextInput className="mt-1" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <label className="text-xs text-muted">
        Currency
        <Select className="mt-1" value={currency} onChange={(e) => setCurrency(e.target.value as 'INR' | 'USD')}>
          <option value="INR">INR</option>
          <option value="USD">USD</option>
        </Select>
      </label>
      <label className="text-xs text-muted">
        Zoho PDF
        <span className="mt-1 flex items-center gap-1.5 rounded-btn border border-line bg-surface px-2.5 py-1.5 text-xs text-heading">
          <Upload size={12} />
          <input
            type="file"
            accept="application/pdf"
            className="w-full text-[11px]"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </span>
      </label>
      <div className="sm:col-span-2 lg:col-span-3">
        <Button size="sm" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save record'}
        </Button>
      </div>
    </div>
  )
}

/** Cancel, credit note or corrected amount on an invoice record: an approval, never a direct edit (REQ-143). */
function ChangeRequest({
  invoice,
  onCancel,
  onDone,
  onError,
}: {
  invoice: InvoiceRecord
  onCancel: () => void
  onDone: () => void
  onError: (m: string | null) => void
}) {
  const [kind, setKind] = useState<'cancel' | 'credit_note' | 'amount'>('cancel')
  const [reason, setReason] = useState('')
  const [amount, setAmount] = useState('')
  const [creditRef, setCreditRef] = useState('')
  const [busy, setBusy] = useState(false)

  const send = async () => {
    onError(null)
    setBusy(true)
    const { error } = await supabase.rpc('request_invoice_change', {
      p_invoice: invoice.id,
      p_kind: kind,
      p_reason: reason,
      p_new_total: kind === 'amount' ? Number(amount) : null,
      p_credit_ref: kind === 'credit_note' ? creditRef : null,
    })
    setBusy(false)
    if (error) return onError(error.message)
    onDone()
  }

  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm font-medium">Request a change to {invoice.zoho_invoice_id ?? invoice.invoice_no}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
          <option value="cancel">Cancel this invoice</option>
          <option value="credit_note">Add a credit note</option>
          <option value="amount">Correct the amount</option>
        </Select>
        {kind === 'amount' && <TextInput type="number" placeholder="Corrected total (INR)" value={amount} onChange={(e) => setAmount(e.target.value)} />}
        {kind === 'credit_note' && <TextInput placeholder="Credit note reference" value={creditRef} onChange={(e) => setCreditRef(e.target.value)} />}
        <TextInput placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !reason.trim()} className="disabled:opacity-50" onClick={() => void send()}>
          {busy ? 'Sending…' : 'Send for approval'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  )
}

function MarkPaid({
  invoice,
  bookingDbId,
  direct,
  onCancel,
  onDone,
  onError,
}: {
  invoice: InvoiceRecord
  bookingDbId: string
  /** 1014: RKS rules (RKS, and Kinetic's freight bookings) mark it paid at once; an NVOCC booking still sends it for approval */
  direct: boolean
  onCancel: () => void
  onDone: () => Promise<void>
  onError: (m: string | null) => void
}) {
  const [method, setMethod] = useState('Kinetic bank') // the stored value is fixed by the database; only its label follows the company
  const rksPay = useCompanyBrand().kind === 'rks'
  const bankLabel = `${rksPay ? 'RKS' : 'Kinetic'} bank`
  const [amount, setAmount] = useState(String(invoice.total_inr ?? invoice.subtotal ?? '')) // the payment must be the full invoice total (rupees), tax included
  const [reference, setReference] = useState('')
  const [paidOn, setPaidOn] = useState(istDay(new Date()))
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)

  const save = async () => {
    onError(null)
    setSaving(true)
    let proof: string | null = null
    if (file) {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
      proof = `${bookingDbId}/payment-proof/${Date.now()}_${safe}`
      const { error: upErr } = await supabase.storage.from('booking-documents').upload(proof, file)
      if (upErr) {
        setSaving(false)
        onError(upErr.message)
        return
      }
    }
    const { error: err } = await supabase.rpc('request_mark_paid', {
      p_invoice: invoice.id,
      p_method: method,
      p_amount: Number(amount),
      p_reference: reference,
      p_paid_on: paidOn,
      p_proof_path: proof,
    })
    setSaving(false)
    if (err) {
      if (proof) await supabase.storage.from('booking-documents').remove([proof])
      onError(err.message)
      return
    }
    await onDone()
  }

  return (
    <div className="space-y-3 rounded-btn border border-line bg-surface-2/40 p-3">
      <p className="text-sm font-medium">
        Mark {invoice.zoho_invoice_id ?? invoice.invoice_no} as paid
      </p>
      <p className="text-[11px] text-muted">
        This marks it paid in the ERP only; the receipt is entered in Zoho separately.
        {direct ? '' : ' Because document release depends on it, an Admin or Approver has to agree.'}
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs text-muted">
          How it was paid
          <Select className="mt-1" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="Kinetic bank">{bankLabel}</option>
            <option>Payment gateway</option>
            <option>Other bank</option>
          </Select>
        </label>
        <label className="text-xs text-muted">
          Amount
          <TextInput className="mt-1" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="text-xs text-muted">
          UTR or receipt reference
          <TextInput className="mt-1" value={reference} onChange={(e) => setReference(e.target.value)} />
        </label>
        <label className="text-xs text-muted">
          Date
          <input
            type="date"
            value={paidOn}
            onChange={(e) => setPaidOn(e.target.value)}
            className="mt-1 w-full rounded-input border border-line bg-surface px-3 py-2 text-sm"
          />
        </label>
      </div>
      <label className="block text-xs text-muted">
        Proof of payment
        <input
          type="file"
          className="mt-1 block text-[11px]"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </label>
      <div className="flex gap-2">
        <Button size="sm" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : direct ? 'Mark paid' : 'Send for approval'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

/**
 * The receipt Zoho produces once a payment is entered there. Staff attach it
 * to a PAID invoice; the customer then sees a Receipt link on their statement.
 * The file goes in the private booking-documents bucket, under the booking.
 */
function ReceiptAttach({
  invoiceId,
  bookingDbId,
  current,
  onDone,
  onError,
}: {
  invoiceId: string
  bookingDbId: string
  current: string | null
  onDone: () => Promise<void>
  onError: (m: string | null) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)

  const go = async () => {
    if (!file) return
    onError(null)
    setBusy(true)
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${bookingDbId}/receipts/${Date.now()}_${safe}`
    const { error: upErr } = await supabase.storage.from('booking-documents').upload(path, file)
    if (upErr) {
      setBusy(false)
      onError(upErr.message)
      return
    }
    const { error: err } = await supabase.rpc('attach_invoice_receipt', {
      p_invoice: invoiceId,
      p_path: path,
      p_file_name: file.name,
    })
    setBusy(false)
    if (err) {
      await supabase.storage.from('booking-documents').remove([path])
      onError(err.message)
      return
    }
    setFile(null)
    await onDone()
  }

  return (
    <div className="flex flex-col gap-1">
      {current && <span className="text-[10px] text-muted">Receipt: {current}</span>}
      <input type="file" accept="application/pdf" className="w-40 text-[10px]" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <Button size="sm" variant="ghost" disabled={!file || busy} onClick={() => void go()}>
        {current ? 'Replace receipt' : 'Attach receipt'}
      </Button>
    </div>
  )
}

function CustomerReportLine({ rep, currency, onError }: { rep: CustomerReport; currency: string; onError: (m: string) => void }) {
  const openProof = async () => {
    if (!rep.reported_proof_path) return
    const { data, error } = await supabase.storage.from('portal-payment-proofs').createSignedUrl(rep.reported_proof_path, 300)
    if (error || !data) { onError(error?.message ?? 'Could not open the proof.'); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }
  return (
    <p className="mt-1 text-[11px] text-text-2" data-testid="customer-report">
      Customer says paid {rep.reported_paid_on ? new Date(rep.reported_paid_on).toLocaleDateString('en-GB') : ''}
      {rep.reported_amount != null ? ` · ${currency} ${fmtMoney(Number(rep.reported_amount))}` : ''}
      {rep.reported_reference ? ` · ref ${rep.reported_reference}` : ''}
      {rep.reported_proof_path && <> · <button type="button" className="underline" onClick={() => void openProof()}>proof</button></>}
      . Check the bank before marking paid.
    </p>
  )
}
