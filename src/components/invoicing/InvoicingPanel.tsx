import { askedOf } from '../../lib/invoiceApprovalStates'
import { ConnectBilled } from './ConnectBilled'
import { useBackState } from '../../lib/backState'
import { useCompanyKind, useFfKind, useRksLook } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useStepState } from '../../lib/historyStep'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { InvoiceEditor, type DocType, type InvoiceRow } from './InvoiceEditor'
import { lineFromItem, newKey } from './lineFromItem'
import { sellLines } from './useFreightOnInvoice'
import { InvoicePdfButton } from './InvoicePdfButton'
import { DraftPdfButton } from './DraftPdfButton'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { VendorBillsPanel } from '../ff/VendorBillsPanel'
import { BookingBankLines } from './BookingBankLines'
import { useFeature } from '../../lib/features'
import { PurchaseInvoicesPanel } from './PurchaseInvoicesPanel'
import { KIND_WORD, PurchaseDocs, PurchaseRow, usePurchaseRead, usePurchaseRun, type PurchaseDoc } from './PurchaseDocs'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import type { EditorLine } from '../../lib/invoiceCalc'
import { owedAmount } from '../../lib/outstandingByCustomer'
import { istDay } from '../../lib/dates'
import type { InvoiceItem } from './ItemSearch'
import { EmptyState } from '../ui/EmptyState'
import { Loading } from '../ui/Loading'
import { ReadFailed } from '../ui/ReadFailed'
import { ZohoLastRun } from './ZohoLastRun'
import { pushInvoiceToZoho, readZohoQueue } from '../finance/zohoPush'
import { ReceiptsDialog, type ReceiptInvoice } from './ReceiptsDialog'
import { MakeReceiptButton } from './MakeReceiptButton'
import { AgentNoteRows, useBookingAgentNotes } from './AgentNoteRows'
import { AdminDeleteInvoiceDialog } from './AdminDeleteInvoiceDialog'
import { TdsLetterStrip, useTdsLetter } from './TdsLetterStrip'
import { loadCostLines } from '../../pages/kinetic/klBookings'
import { isSlotLine } from '../../pages/kinetic/klSlotRules'
import { isFreightLine } from '../../lib/freightDue'
import { BILL_NAME, billsFreight, billsLocal, sellToBill, type BillType } from '../../lib/billType'
import { proformaState } from '../../lib/proformaState'
import { DocsMissingCell } from './DocsMissing'
import { docsMissingFor, docsMissingTarget, docsTabHref, type DocsMissingRow } from '../../lib/docsMissing'
import { approvalStates, stateLine, toRedo, type ApprovalState } from '../../lib/invoiceApprovals'

type Tab = 'all' | 'sales' | 'purchase' | 'debit_note' | 'credit_note'
const TABS: { key: Tab; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'sales', label: 'Sales' }, { key: 'purchase', label: 'Purchase' },
  { key: 'debit_note', label: 'Debit Note' }, { key: 'credit_note', label: 'Credit Note' },
]
const kindOf = (i: InvoiceRow): Tab => (i.doc_kind === 'Credit Note' ? 'credit_note' : i.doc_kind === 'Debit Note' ? 'debit_note' : i.type === 'AP' || i.doc_kind === 'Vendor Bill' ? 'purchase' : 'sales')
const CHIP: Record<Tab, { text: string; cls: string }> = {
  all: { text: '', cls: '' }, sales: { text: 'SALES', cls: 'bg-oks text-ok' }, purchase: { text: 'PURCHASE', cls: 'bg-ins text-in' },
  debit_note: { text: 'DEBIT NOTE', cls: 'bg-was text-wa' }, credit_note: { text: 'CREDIT NOTE', cls: 'bg-ers text-er' },
}

/** Ocean freight of this freight booking is billed already (a proforma or a tax invoice). */
export const freightBilled = async (ffId: string): Promise<boolean> => {
  const { data } = await supabase.from('invoices').select('bill_type, doc_kind, status, deleted_at, invoice_lines(particulars)').eq('ff_shipment_id', ffId).eq('type', 'AR')
  return billsFreight((data ?? []) as Parameters<typeof billsFreight>[0])
}

/** Kinetic NVOCC (28 Dec): the sell lines of the booking's Costing a new invoice starts with, and its type. What is billed already is left out. Sell only: buy never comes here. */
const nvSell = async (bookingId: string, bill?: BillType): Promise<{ bill?: BillType; lines: PrefillCharge[] }> => {
  const [cost, { data }] = await Promise.all([loadCostLines(bookingId), supabase.from('invoices').select('id, created_at, bill_type, doc_kind, status, made_in_erp, document_request_id, deleted_at, invoice_lines(particulars)').eq('booking_id', bookingId).eq('type', 'AR')])
  const made = (data ?? []) as Parameters<typeof billsLocal>[0]
  return sellToBill(cost.lines.filter((l) => l.type === 'sell' && l.amount > 0 && !isSlotLine(l.name)).map((l) => ({ name: l.name, chargeCodeId: null, amount: l.amount, currency: l.currency })),
    { freight: made.some((r) => billsFreight([r as Parameters<typeof billsFreight>[0][number]])), local: billsLocal(made) }, isFreightLine, bill)
}

/** Charges as editor lines, matched to the Invoice Items master. */
export const linesOf = async (charges: PrefillCharge[]): Promise<EditorLine[]> => {
    const lines: EditorLine[] = []
    for (const c of charges) {
      let item: InvoiceItem | null = null
      if (c.chargeCodeId && /^[0-9a-f-]{36}$/.test(c.chargeCodeId)) {
        const { data } = await supabase.from('invoice_items').select('id, item_code, name, sac_hsn, gst_rate, default_uom, default_currency, default_rate, applies_to').eq('id', c.chargeCodeId).maybeSingle()
        item = data as InvoiceItem | null
      }
      if (!item) {
        const { data } = await supabase.from('invoice_items').select('id, item_code, name, sac_hsn, gst_rate, default_uom, default_currency, default_rate, applies_to').ilike('name', c.name).order('active', { ascending: false }).limit(1)
        item = ((data as InvoiceItem[]) ?? [])[0] ?? null
      }
      if (item) lines.push({ ...lineFromItem(item, c.currency, 'booking'), currency: c.currency, exRate: c.currency === 'INR' ? 1 : 0, rate: c.amount, qty: c.qty ?? 1, ...(c.unit ? { uom: c.unit } : {}) })
      else lines.push({ key: newKey(), itemId: null, name: c.name, sac: null, narration: '', qty: c.qty ?? 1, uom: c.unit || 'NOS', currency: c.currency, exRate: c.currency === 'INR' ? 1 : 0, rate: c.amount, discount: 0, gstRate: 18, source: 'booking', validTo: null })
    }
    return lines
}

/**
 * The release rule (documents and the Delivery Order go out only when every invoice is paid in Zoho, unless an Admin
 * overrides it with a reason). It is not part of the Invoicing mockup, so it sits on the Documents tab and shows only
 * when it is holding something back.
 */
export function ReleaseStrip({ ff, booking }: { ff?: { id: string }; booking?: { id: string } }) {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const role = String(viewAs ?? user?.role ?? '')
  const access = useAccess()
  const rksStrip = useRksLook()
  const rksCoStrip = useCompanyKind() !== 'fedrex' // Kinetic too (21 Dec)
  const rksOnlyStrip = useFfKind() === 'rks'
  const [blocked, setBlocked] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('release_blocked_reason', { p_booking: booking?.id ?? null, p_ff: ff?.id ?? null })
    setBlocked((data as string | null) ?? null)
  }, [booking?.id, ff?.id]) // ids, not the objects: callers pass `ff={{ id, ref }}` made fresh on every render, which refetched on every render
  useEffect(() => { void load() }, [load])
  if (!blocked) return null
  // F78: at RKS there is one DO rule and one place to release it, the Lifecycle step; the second button here never unlocked that step
  if (rksOnlyStrip && ff) {
    if (/^No invoice is raised/.test(blocked)) return null // nothing to release yet: the booking is still early
    return (
      <div className="rounded-btn border border-line bg-surface-2/50 p-3 text-xs" data-testid="do-strip">
        <p className="font-semibold text-heading">The DO cannot go to the CHA yet</p>
        <p className="mt-0.5 text-accent-orange">{blocked}</p>
        <Link to={{ search: '?tab=lifecycle' }} className="bk-link mt-1 inline-block font-semibold">Open the step "DO release to CHA"</Link>
      </div>
    )
  }
  return (
    <div className="rounded-btn border border-line bg-surface-2/50 p-3 text-xs">
      <p className="font-semibold text-heading">Release of documents and the Delivery Order</p>
      {/* 20 Dec (page plan, Ameya's pick): RKS shows no Zoho wording outside Finance, so "not paid in Zoho yet" reads "not paid yet" (same check) */}
      <p className="text-accent-orange">{rksCoStrip ? blocked.replace(/ paid in Zoho yet/i, ' paid yet') : blocked}</p>
      {(rksStrip ? access.can('acc.invoice.override_release.use') : role === 'admin') && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for releasing before payment (required, logged)" className="min-w-[18rem] flex-1 rounded-input border border-line bg-surface px-3 py-1.5" />
          <Button size="sm" variant="secondary" disabled={reason.trim().length < (rksStrip ? 10 : 1)} title={rksStrip ? '10 letters or more' : undefined} className="disabled:opacity-50" onClick={async () => {
            const { error } = await supabase.rpc('override_release', { p_booking: booking?.id ?? null, p_ff: ff?.id ?? null, p_reason: reason })
            setMsg(error ? error.message : 'Override recorded with your name and the reason.')
            if (!error) { setReason(''); await load() }
          }}>Override release</Button>
        </div>
      )}
      {msg && <p className="mt-1 text-muted">{msg}</p>}
    </div>
  )
}

export interface PrefillCharge { name: string; chargeCodeId: string | null; amount: number; currency: string; qty?: number; unit?: string }

/**
 * The Invoicing tab of a booking or shipment (mockup screen 1): All, Sales, Purchase, Debit Note and Credit Note with
 * counts, and + Add with the four choices. Open takes you to the invoice editor (mockup screen 2). The bottom strip is
 * the release rule: documents and the Delivery Order go out only when every invoice here is paid in Zoho, unless an
 * Admin overrides it with a reason.
 */
export function InvoicingPanel({
  booking, ff, partyId, partyName, prefill, withLocals, lane, onHold, closed = false, again = 0, onChanged,
}: {
  /** goes up when the payments beside this list changed something: it is read again */
  again?: number
  /** something changed here */
  onChanged?: () => void
  /** A booking on hold takes no new invoice (the server refuses it too, migration 0217). */
  onHold?: boolean
  /** closed for this person: no new sales invoice or note (the server refuses it); a vendor's bill still goes in, a line invoice from Accounts only (SQL 4027) */
  closed?: boolean
  booking?: { id: string; ref: string }
  ff?: { id: string; ref: string }
  partyId?: string | null
  /** The booking party as written on the booking, when it is not linked to a party. */
  partyName?: string | null
  prefill?: { lines: PrefillCharge[]; nonce: number }
  /** The booking's saved locals were asked for in a new invoice: a Local one, or the freight invoice with the locals on it (SQL 4098) */
  withLocals?: { bill: 'local' | 'freight'; nonce: number }
  lane?: { mode?: string | null; origin?: string | null; destination?: string | null }
}) {
  const isRksKind = useFfKind() === 'rks'
  const rksOnly = useFfKind() === 'rks' && !!ff
  const payWords = useCompanyKind() !== 'fedrex' // F164: "Record payment", on Kinetic too
  const isRksPanel = isRksKind && !booking
  // 1750 (change 10): on a Kinetic NVOCC booking the proforma rows get the same Docs missing column. It shows only once the database
  // answers for them (SQL 1750), so before that the tab looks as it does today. Never on RKS or Fedrex.
  const klCo = useCompanyKind() === 'kinetic', klPanel = klCo && !!booking
  const companyKind = useCompanyKind()
  const nvBank = useFeature('bank_nvocc') && klPanel // D2: its matched bank lines
  const panelUser = useCurrentUser()
  const panelViewAs = useAuthStore((s) => s.viewAsRole)
  // Ameya (Dec 12): staff must not see sell rates, so only an Admin can start an invoice from the approved sell lines
  const sellAdmin = String(panelViewAs ?? panelUser?.role ?? '') === 'admin'
  const access = useAccess()
  const mayAdd = isRksPanel ? (access.can('acc.invoice.create.use') || access.can('rb.invoicing.use')) : (access.can('acc.invoice.create.use') || access.can('kb.invoicing.use'))
  const mayReceipt = access.can('acc.receipts.use')
  // Siddharth (section 10, idea 4): each created invoice shows Waiting, Pushed or Failed with the reason, and Accounts and Admin can retry
  const mayPush = isRksKind && access.can('acc.zoho.use')
  const [pushing, setPushing] = useState('')
  const [msgZ, setMsgZ] = useState('')
  const [zohoWait, setZohoWait] = useState<Set<string>>(new Set()) // kr/022: Zoho does not answer, the push waits
  const zohoState = (i: InvoiceRow): { word: 'Pushed' | 'Failed' | 'Waiting' | 'Queued'; why?: string } | null => {
    if (!isRksKind || !i.made_in_erp || !i.locked_at || i.status === 'Cancelled') return null
    const err = (i as { zoho_last_error?: string | null }).zoho_last_error
    if (err) return { word: 'Failed', why: err }
    if (!i.zoho_invoice_id && zohoWait.has(i.id)) return { word: 'Queued', why: 'goes by itself when Zoho is back' }
    // 21 Dec (Sudarshan Sir via Siddharth): on RKS the Zoho controls are Admin-only (SQL 0833), so staff are told who links it
    return i.zoho_invoice_id ? { word: 'Pushed' } : { word: 'Waiting', why: mayPush ? undefined : 'an Admin links it to Zoho' }
  }
  const [rows, setRows] = useState<InvoiceRow[]>([])
  // which booking the rows are of, and whether the last read worked: until then nothing is called empty
  const [got, setGot] = useState<{ of: string | null; failed: boolean }>({ of: null, failed: false }), gotOf = useRef<string | null>(null)
  // Siddharth, 23 Dec: purchase invoices are rows of this list, each under the sales invoice it came with; Purchase shows them alone. A file on a
  // proforma that is not approved yet is only named on that sales row (SQL 2870)
  const { lists: buys, failed: buysFailed, again: buysAgain } = usePurchaseRead({ ffId: ff?.id, bookingId: booking?.id })
  const purchases = useMemo(() => buys?.docs.filter((d) => d.confirmed) ?? [], [buys])
  const purchaseDocs = purchases.length
  const toLink = purchases.filter((d) => !d.paid).length
  const { said: buySaid, setSaid: setBuySaid, run: runBuy } = usePurchaseRun()
  const [tab, setTab] = useBackState<Tab>('invoicing-panel.tab', 'all')
  const [choosing, setChoosing] = useState(false)
  // Siddharth 11 Dec: once the rates are approved, Accounts starts the customer invoice from the approved sell lines (server: 0672)
  const [own, setOwn] = useState<{ lines: PrefillCharge[]; nonce: number } | null>(null)
  const [fromRatesMsg, setFromRatesMsg] = useState('')
  const pf = prefill ?? own
  // 24 Dec (Siddharth): an opened invoice is a step in the history, so Back returns to this booking's invoices and not to the page before the booking
  const [stepEditor, setEditor] = useStepState<{ id: string | null; docType: DocType; against?: InvoiceRow | null; lines?: EditorLine[]; bill?: BillType; locals?: boolean }>('editor', (e) => !!e.id)
  const [pickingCredit, setPickingCredit] = useState(false)
  const [noteKind, setNoteKind] = useState<'credit_note' | 'debit_note'>('credit_note')
  const [showPurchase, setShowPurchase] = useState(false)
  // RKS: balance due on each issued Tax Invoice and Debit Note, and the Receipts dialog (record a payment from the booking)
  const [bal, setBal] = useState<Map<string, number>>(new Map())
  // Kinetic NVOCC: what is open on a proforma, for its status only
  const [pfBal, setPfBal] = useState<Map<string, number>>(new Map())
  const [receiptFor, setReceiptFor] = useState<ReceiptInvoice | null>(null)
  // SQL 1940 (Ameya 19 Dec): an Admin can delete a created RKS invoice (Tax Invoice, Debit or Credit Note), with a reason; drafts keep
  // their own Delete inside the editor. The database checks the role and refuses one that is in Zoho.
  const [deleteFor, setDeleteFor] = useState<string | null>(null)
  const mayAdminDelete = isRksPanel && sellAdmin
  // 1530 (change 10): what each open sales proforma still lacks before its Tax Invoice (RKS bookings)
  const [dm, setDm] = useState<Map<string, DocsMissingRow>>(new Map())
  // 22 Dec (SQL 2660): where each invoice that is not final yet stands with the three approvers
  const [appr, setAppr] = useState<Map<string, ApprovalState>>(new Map())
  const adminView = useIsAdminView()
  // 30 Dec 2026 (Siddharth): the debit notes to an agent that name this booking, Admins of RKS and Kinetic only
  const agentNotes = useBookingAgentNotes(adminView && companyKind !== 'fedrex', companyKind === 'kinetic', booking ?? ff), noteN = agentNotes.rows.length
  // 1520 (change 2): TDS deducted on this booking, and is the customer's TDS letter in?
  const { state: tds, reload: reloadTds } = useTdsLetter(ff?.id ?? null, booking?.id ?? null)

  const load = useCallback(async () => {
    const col = booking ? 'booking_id' : 'ff_shipment_id'
    const id = booking?.id ?? ff?.id
    if (!id) return
    const { data, error } = await supabase.from('invoices').select('*').eq(col, id).order('created_at', { ascending: false })
    if (error) { if (gotOf.current !== id) { gotOf.current = null; setRows([]) } setGot({ of: gotOf.current, failed: true }); return }
    gotOf.current = id; setGot({ of: id, failed: false })
    const list = (data as InvoiceRow[]) ?? []
    setRows(list)
    if (mayPush) void readZohoQueue(null).then((q) => setZohoWait(q.waiting))
    const ids = isRksPanel
      ? list.filter((r) => r.type === 'AR' && (((r.doc_kind === 'Tax Invoice' || r.doc_kind === 'Debit Note') && !['Draft', 'Cancelled', 'Void'].includes(String(r.status ?? '')) && !!r.locked_at)
          // 1520 (change 2): customers pay against the proforma, so a saved Proforma takes receipts too
          || (r.doc_kind === 'Proforma' && !!r.made_in_erp && !['Cancelled', 'Void'].includes(String(r.status ?? ''))))).map((r) => r.id)
      : []
    if (ids.length) {
      const { data: b } = await supabase.rpc('invoice_balances', { p_ids: ids })
      setBal(new Map(((b as { invoice_id: string; balance: number }[]) ?? []).map((x) => [x.invoice_id, Number(x.balance)])))
    } else setBal(new Map())
    const pf = isRksPanel || klPanel ? list.filter((r) => r.type === 'AR' && r.doc_kind === 'Proforma' && !r.locked_at && !['Cancelled', 'Void'].includes(String(r.status ?? ''))).map((r) => r.id) : []
    setDm(pf.length ? await docsMissingFor(pf) : new Map())
    const made = klPanel ? list.filter((r) => pf.includes(r.id) && r.made_in_erp).map((r) => r.id) : []
    setPfBal(made.length ? new Map((((await supabase.rpc('invoice_balances', { p_ids: made })).data as { invoice_id: string; balance: number }[]) ?? []).map((x) => [x.invoice_id, Number(x.balance)])) : new Map())
    // SQL 2807: Kinetic NVOCC invoices go through the same approvals
    setAppr(isRksPanel || klPanel ? await approvalStates(list.filter((r) => r.type === 'AR' && !!r.made_in_erp && !r.locked_at).map((r) => r.id)) : new Map())
    void reloadTds()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking?.id, ff?.id, isRksPanel, klPanel, mayPush])
  useEffect(() => { void load() }, [load, again])
  const docsCol = isRksPanel || (klPanel && dm.size > 0)
  // Final decisions (14 Dec): the Invoicing page's invoice number opens this tab with `invoice=<id>`; open that invoice (its editor has
  // View PDF and Download PDF) once the rows are read. The parameter stays while it is open (24 Dec), so Back from a page opened inside it returns to it.
  const [sp, setSp] = useSearchParams()
  // the card "Sales invoices yet to be made" opens a new one here (?new=sales)
  const startNew = sp.get('new') === 'sales' && !!(ff || booking) && mayAdd && !onHold && !closed
  useEffect(() => {
    if (!startNew) return
    const bill = sp.get('bill') as BillType | null // the type the button named (Kinetic NVOCC); it can still be changed on the invoice
    const next = new URLSearchParams(sp); next.delete('new'); next.delete('bill'); setSp(next, { replace: true })
    setEditor(null) // one that is open goes first, else its lines would stay under the new type
    setTimeout(() => add('sales', bill && bill in BILL_NAME ? bill : undefined))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startNew])
  const wanted = sp.get('invoice')
  const asked = !stepEditor && wanted ? rows.find((x) => x.id === wanted) : undefined
  const askedKind = asked && kindOf(asked)
  const editor = stepEditor ?? (asked && askedKind ? { id: asked.id, docType: askedKind === 'purchase' || askedKind === 'all' ? 'sales' as DocType : askedKind, against: undefined, lines: undefined, bill: undefined, locals: undefined } : null)
  const closeEditor = () => { if (stepEditor) setEditor(null); else { const next = new URLSearchParams(sp); next.delete('invoice'); setSp(next, { replace: true }) } }

  // The charge sheet asks for an invoice prefilled from its selected lines.
  useEffect(() => {
    if (!pf || pf.lines.length === 0) return
    void linesOf(pf.lines).then((lines) => setEditor({ id: null, docType: 'sales', lines }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pf?.nonce])

  // the booking's saved locals in a new invoice: alone, or after the freight at the booking's sell (SQL 4098)
  useEffect(() => {
    if (!withLocals || !booking) return
    if (withLocals.bill === 'local') return setEditor({ id: null, docType: 'sales', bill: 'local', locals: true })
    const open = (lines?: EditorLine[]) => setEditor({ id: null, docType: 'sales', bill: 'freight', locals: true, ...(lines?.length ? { lines } : {}) })
    void nvSell(booking.id, 'freight').then(async (s) => open(await linesOf(s.lines)), () => open())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withLocals?.nonce])

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: rows.length, sales: 0, purchase: 0, debit_note: 0, credit_note: 0 }
    for (const r of rows) c[kindOf(r)]++
    c.purchase += purchaseDocs; c.debit_note += noteN; c.all += purchaseDocs + noteN
    return c
  }, [rows, purchaseDocs, noteN])
  const shown = rows.filter((r) => tab === 'all' || kindOf(r) === tab)
  const byId = new Map(rows.map((r) => [r.id, r]))
  const taxInvoices = rows.filter((r) => r.doc_kind === 'Tax Invoice' && r.locked_at)
  const canNote = access.can('acc.invoice.credit_debit_note.use')

  if (editor) {
    return (
      <InvoiceEditor
        invoiceId={editor.id} docType={editor.docType} booking={booking} ff={ff} prefillLines={editor.lines} prefillParty={partyId || partyName ? { id: partyId ?? null, name: partyName ?? '' } : null}
        against={editor.against} startBill={editor.bill} withLocals={editor.locals} lane={lane} onClose={() => { closeEditor(); void load(); onChanged?.() }}
        key={`${editor.docType}:${editor.id ?? editor.against?.id ?? 'new'}`} onCreditNote={canNote && editor.id && byId.get(editor.id) ? () => setEditor({ id: null, docType: 'credit_note', against: byId.get(editor.id ?? '') }) : undefined}
      />
    )
  }

  // K16: our own ERP number shows at once; a linked Zoho number is only a second reference
  const numberOf = (i: InvoiceRow) => i.erp_ref ?? i.invoice_no ?? i.zoho_invoice_number ?? '—'
  // "INV-2026-0412", "Draft · ERP-0098", "BILL-7781 (vendor)", "CN-2026-0031 for INV-2026-0412" (a note that is not created yet is a draft too)
  // a proforma of RKS or Kinetic says where its money and its approval stand, not "Draft"
  const klState = (i: InvoiceRow) => (klCo || isRksKind ? proformaState(i, bal.get(i.id) ?? pfBal.get(i.id), askedOf(appr, i.id), istDay(new Date())) : null)
  const reference = (i: InvoiceRow) => {
    const draft = !i.locked_at && i.made_in_erp && !klState(i)
    const base = draft ? `Draft · ${i.erp_ref ?? i.invoice_no}` : i.type === 'AP' || i.doc_kind === 'Vendor Bill' ? `${i.invoice_no ?? i.erp_ref ?? '—'} (vendor)` : numberOf(i)
    const against = i.against_invoice_id ? byId.get(i.against_invoice_id) : null
    return against ? `${base} for ${numberOf(against)}` : base
  }
  const status = (i: InvoiceRow): [string, string] => {
    if (i.status === 'Cancelled') return ['Cancelled', 'text-muted']
    const p = klState(i)
    if (p) return [p, p === 'Paid' ? 'text-ok' : p === 'Unpaid' ? 'text-heading' : 'text-wa']
    if (i.zoho_invoice_id) return [i.zoho_status === 'Paid' ? 'Paid' : 'Linked to Zoho', 'text-ok']
    if (i.status === 'Paid') return ['Paid', 'text-ok']
    if (i.made_in_erp && !i.locked_at) return ['Draft', 'text-wa']
    return [i.doc_kind === 'Proforma' ? 'Draft' : i.doc_kind, 'text-heading']
  }

  const add = (k: DocType | 'purchase', bill?: BillType) => {
    setChoosing(false)
    if (k === 'purchase') return setShowPurchase(true)
    // a debit note, like a credit note, is raised against a created Tax Invoice (spec B1)
    if (k === 'credit_note' || k === 'debit_note') {
      if (canNote && taxInvoices.length === 1) return setEditor({ id: null, docType: k, against: taxInvoices[0] }) // only one to choose from: its number stands in the head of the note
      setNoteKind(k); return setPickingCredit(true)
    }
    // SQL 4052: a new sales invoice of a freight booking starts with Ocean Freight as the booking's sell, for everybody who makes invoices; it is not typed over there
    if (k === 'sales' && ff?.id && (companyKind === 'rks' || companyKind === 'kinetic')) {
      const ffId = ff.id
      void (async () => {
        // the freight is on an invoice already: this one starts empty, as a local invoice
        if (await freightBilled(ffId)) return setEditor({ id: null, docType: k, bill: 'local' })
        if (bill === 'local') return setEditor({ id: null, docType: k, bill })
        const lines = await sellLines(ffId, null, companyKind === 'kinetic')
        setEditor({ id: null, docType: k, bill, ...(lines.length ? { lines } : {}) })
      })()
      return
    }
    if (k === 'sales' && klPanel && (!bill || bill === 'freight' || bill === 'local')) {
      void nvSell(booking!.id, bill).then(async (s) => setEditor({ id: null, docType: k, bill: s.bill, ...(s.lines.length ? { lines: await linesOf(s.lines) } : {}) }), () => setEditor({ id: null, docType: k, bill }))
      return
    }
    setEditor({ id: null, docType: k, bill })
  }

  const onSale = (d: PurchaseDoc, id: string) => (d.sales ? d.sales.some((x) => x.id === id) : d.invoice_id === id)
  // a purchase on several sales invoices is one row, under the first of them; the others name it
  const firstSale = (d: PurchaseDoc) => shown.find((r) => onSale(d, r.id))?.id
  const buyRow = (d: PurchaseDoc, under: boolean) => (
    <PurchaseRow key={d.id} d={d} mayLink={!!buys?.may_link} mayPay={!!buys?.may_pay} run={runBuy} onError={(text) => setBuySaid({ ok: false, text })}
      table={{ docsCol, under, connect: !!buys?.may_add, onSales: (id) => { const s = byId.get(id); return s?.made_in_erp ? () => setEditor({ id: s.id, docType: kindOf(s) === 'debit_note' ? 'debit_note' : 'sales' }) : undefined } }} />
  )
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* 15 Dec: on an RKS booking the "last sent to Zoho" line is gone; each invoice row shows its own Zoho status */}
        <div><h3 className="text-xl font-bold text-heading">Invoicing</h3>{isRksKind && !isRksPanel && <ZohoLastRun />}</div>
        {/* Siddharth 79: on hold, the button stays in place but disabled, with a one-line hint below saying why */}
        {mayAdd && isRksPanel && sellAdmin && ff?.id && <Button size="sm" variant="secondary" disabled={!!onHold || closed} className="disabled:opacity-50" title={onHold ? 'On hold. Resume the booking to start an invoice from the approved rates.' : closed ? 'This booking is closed. Ask an Admin to open it.' : undefined} onClick={async () => {
          setFromRatesMsg('')
          const { data, error } = await supabase.rpc('rks_approved_sell_lines', { p_ff: ff.id })
          if (error) return setFromRatesMsg(error.message)
          const rows = (data as { item_name: string; quantity: number; unit: string; currency: string; sell_rate: number }[]) ?? []
          if (!rows.length) return setFromRatesMsg('No sell rate is typed on this booking yet. Type it under Rates on the Overview.')
          setOwn({ nonce: Date.now(), lines: rows.map((r) => ({ name: r.item_name, currency: r.currency, amount: Number(r.sell_rate), qty: Number(r.quantity), unit: r.unit }) as PrefillCharge) })
        }}>Start from approved rates</Button>}
        {mayAdd && <span title={onHold ? 'On hold. Resume the booking to raise an invoice.' : undefined}><Button size="sm" disabled={!!onHold} onClick={() => setChoosing((v) => !v)}>+ Add ▾</Button></span>}
      </div>
      {msgZ && <p className="text-xs text-muted">{msgZ}</p>}
      <TdsLetterStrip closed={closed} ff={ff} booking={booking} state={tds} onChanged={() => void load()} />
      {fromRatesMsg && <p className="text-xs text-warning">{fromRatesMsg}</p>}
      {mayAdd && isRksPanel && sellAdmin && ff?.id && onHold && <p className="text-xs text-muted" data-testid="from-rates-hint">Start from approved rates is off while the booking is on hold. Resume it to raise an invoice.</p>}
      {choosing && closed && <p className="text-[13px] text-muted" data-testid="closed-add">This booking is closed, so only a purchase invoice can be added. For a sales invoice or a note, ask an Admin to open it.</p>}
      {choosing && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {([
            ['sales', 'Sales', 'Invoice to a customer'], ['purchase', 'Purchase', "A vendor's bill"],
            ['debit_note', 'Debit Note', 'Further charges against an invoice'], ['credit_note', 'Credit Note', 'Reduce or cancel an invoice'],
          ] as const).map(([k, t, d]) => (
            <button key={k} disabled={closed && k !== 'purchase'} title={closed && k !== 'purchase' ? 'This booking is closed. Ask an Admin to open it.' : undefined} onClick={() => add(k)} className="rounded-btn border border-line bg-surface px-3 py-2.5 text-left shadow-sm enabled:hover:border-primary enabled:hover:bg-oks disabled:cursor-not-allowed disabled:opacity-50">
              <p className="text-[13px] font-semibold text-heading">{t}</p>
              <p className="text-xs text-muted">{d}</p>
            </button>
          ))}
        </div>
      )}
      {pickingCredit && (
        <div className="rounded-btn border border-line bg-surface-2/50 p-3 text-sm">
          {!canNote ? <p className="text-muted">Only Finance or an Admin can raise a credit or debit note.</p> : taxInvoices.length === 0 ? <p className="text-muted">A credit or debit note is raised against a created Tax Invoice. There is none on this {booking ? 'booking' : 'shipment'} yet.</p> : (
            <div className="flex flex-wrap items-center gap-2">
              <span>{noteKind === 'debit_note' ? 'Debit note' : 'Credit note'} against:</span>
              {taxInvoices.map((t) => <Button key={t.id} size="sm" variant="secondary" onClick={() => { setPickingCredit(false); setEditor({ id: null, docType: noteKind, against: t }) }}>{reference(t)}</Button>)}
              <Button size="sm" variant="ghost" onClick={() => setPickingCredit(false)}>Cancel</Button>
            </div>
          )}
        </div>
      )}
      {showPurchase && (
        <div className="space-y-2">
          <PurchaseDocs closed={closed} ffId={ff?.id} bookingId={booking?.id} bookingRef={(ff ?? booking)?.ref ?? ''} onClose={() => setShowPurchase(false)}
            forInvoices={rows.filter((r) => r.type === 'AR' && r.doc_kind !== 'Credit Note' && r.made_in_erp && !['Cancelled', 'Void'].includes(String(r.status ?? ''))).map((r) => ({ id: r.id, label: reference(r) }))} />
          {/* the older form with items and amounts: nothing was ever entered in it at RKS, so it stays only for those who hold its tick */}
          {(!isRksPanel && access.can('rb.vendor_bills.use')) && (ff ? <PurchaseInvoicesPanel ff={ff} onClose={() => setShowPurchase(false)} /> : booking ? <PurchaseInvoicesPanel kind="booking" ff={{ id: booking.id, ref: booking.ref }} onClose={() => setShowPurchase(false)} /> : null)}
          {/* 15 Dec: staff never see buy, rebate or what is paid to the line, so the buy-based vendor lines are Admin only on RKS */}
          {ff && (!isRksPanel || sellAdmin) ? <VendorBillsPanel shipmentDbId={ff.id} /> : null}
        </div>
      )}

      {/* 15 Dec: the type filters show only once the booking has an invoice */}
      {(rows.length > 0 || purchaseDocs > 0 || noteN > 0) && <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold ${tab === t.key ? 'bg-heading text-white dark:text-surface' : 'bg-surface-2 text-body hover:bg-line'}`}>{t.label} ({counts[t.key]})</button>
        ))}
      </div>}

      {toLink > 0 && <p className="text-[13px] font-semibold text-er" data-testid="purchase-to-link">{toLink} purchase payment{toLink === 1 ? '' : 's'} to link</p>}
      {buys?.may_add && <ConnectBilled ffId={ff?.id} bookingRef={ff ? undefined : booking?.ref} docs={buys.docs} land={sp.get('connect') === '1'} />}
      {buySaid && <p role={buySaid.ok ? 'status' : 'alert'} className={`text-[13px] ${buySaid.ok ? 'text-ok' : 'text-er'}`}>{buySaid.text}</p>}
      <div className="overflow-x-auto">
        {receiptFor && <ReceiptsDialog invoice={receiptFor} onClose={() => setReceiptFor(null)} onChanged={() => { void load(); onChanged?.() }} />}
        {deleteFor && <AdminDeleteInvoiceDialog invoiceId={deleteFor} onClose={() => setDeleteFor(null)} onDeleted={() => { setDeleteFor(null); void load(); onChanged?.() }} onCreditNote={canNote && byId.get(deleteFor) ? () => { const against = byId.get(deleteFor); setDeleteFor(null); setEditor({ id: null, docType: 'credit_note', against }) } : undefined} />}
        <table className={`w-full min-w-[820px] text-left text-sm ${rksOnly ? 'phone-cards inv-cards' : ''}`}>
          <thead>
            <tr className="border-b-2 border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
              <th className="px-3 py-2">Type</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Party</th>
              <th className="px-3 py-2 text-right">Taxable</th><th className="px-3 py-2 text-right">Tax</th><th className="px-3 py-2 text-right">Total</th><th className="px-3 py-2">Status</th>{docsCol && <th className="px-3 py-2">Docs missing</th>}<th className="px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {/* purchases with no sales invoice in this list come after it */}
            {shown.map((i) => {
              const k = kindOf(i)
              const [st, cls] = status(i)
              return (
                <Fragment key={i.id}>
                <tr className="border-b border-line">
                  <td className="px-3 py-2.5"><span className={`rounded-badge px-2 py-0.5 text-[10px] font-bold ${CHIP[k].cls}`}>{CHIP[k].text}</span></td>
                  <td className="px-3 py-2.5 text-[13px] text-heading">
                    {i.made_in_erp
                      ? <button type="button" className="font-medium text-link hover:underline" title="Open this invoice" data-testid="invoice-ref-open" onClick={() => setEditor({ id: i.id, docType: k === 'all' || k === 'purchase' ? 'sales' : k })}>{reference(i)}</button>
                      : reference(i)}
                    {(buys?.docs ?? []).filter((d) => onSale(d, i.id) && (tab === 'sales' || !d.confirmed || firstSale(d) !== i.id)).map((d) => <span key={d.id} className="block text-xs text-muted" data-testid="sales-purchase">{KIND_WORD[d.kind ?? 'other']}: {d.vendor_invoice_no || d.file_name}{d.confirmed && (d.sales?.find((x) => x.id === i.id)?.confirmed ?? true) ? '' : ' · linked once approved'}</span>)}
                  </td>
                  <td className="px-3 py-2.5 text-[13px]">{fmtDate(i.invoice_date)}</td>
                  <td className="px-3 py-2.5 text-[13px]">{i.party_name}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-[13px]">{owedAmount(i.currency ?? 'INR', Number(i.subtotal))}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-[13px]">{owedAmount(i.currency ?? 'INR', Number(i.tax_total))}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-[13px]">{i.currency && i.currency !== 'INR' ? `${i.currency} ` : ''}{owedAmount(i.currency ?? 'INR', Number(i.grand_total ?? i.total_inr))}</td>
                  <td className={`px-3 py-2.5 text-[13px] font-semibold ${cls}`}>{st}
                    {(() => { const q = appr.get(i.id)?.request; return q && q.status !== 'Withdrawn' ? <span data-testid="approval-state" className={`mt-0.5 block text-[11px] font-semibold ${toRedo(q) ? 'text-er' : q.status === 'Approved' ? 'text-ok' : 'text-wa'}`}>{stateLine(q)}</span> : null })()}
                    {(() => { const z = zohoState(i); return z ? (
                      <span className="mt-0.5 block text-[11px] font-normal text-muted" data-testid="zoho-state">
                        Zoho: <b className={z.word === 'Failed' ? 'text-er' : z.word === 'Pushed' ? 'text-ok' : 'text-wa'}>{z.word}</b>{z.why ? ` · ${z.why}` : ''}
                        {mayPush && z.word !== 'Pushed' && <button type="button" disabled={pushing === i.id} className="ml-2 font-semibold text-link hover:underline disabled:opacity-50" onClick={async () => { setPushing(i.id); const why = await pushInvoiceToZoho(i.id); setPushing(''); setMsgZ(why ? `Not sent: ${why}` : 'Sent to Zoho.'); void load() }}>{pushing === i.id ? 'Sending…' : z.word === 'Failed' ? 'Retry' : 'Push now'}</button>}
                      </span>) : null })()}
                  </td>
                  {docsCol && <td className="px-3 py-2.5">{i.doc_kind === 'Proforma' && !i.locked_at ? <DocsMissingCell row={dm.get(i.id)} to={docsTabHref(docsMissingTarget({ ffId: ff?.id, bookingId: booking?.id, kinetic: klPanel }))} /> : <span className="text-muted">—</span>}</td>}
                  <td className="px-3 py-2.5 text-[13px]">
                    {i.made_in_erp ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <button className="text-heading hover:underline" onClick={() => setEditor({ id: i.id, docType: k === 'all' || k === 'purchase' ? 'sales' : k })}>Open</button>
                        {/* access plan 22 Dec: a proforma held for approval has only the draft PDF for staff (see InvoiceEditor) */}
                        {appr.get(i.id)?.hold && !adminView ? <DraftPdfButton invoiceId={i.id} compact /> : <InvoicePdfButton invoiceId={i.id} label="PDF" compact />}
                        {(i as { customer_po_number?: string | null }).customer_po_number && <span className="rounded-badge bg-surface-2 px-1.5 py-px text-[10px] text-muted" title="Customer PO">PO {(i as { customer_po_number?: string | null }).customer_po_number}{(i as { customer_po_path?: string | null }).customer_po_path ? ' + file' : ''}</span>}
                        {bal.has(i.id) && mayReceipt && (
                          <button className="font-semibold text-link hover:underline" data-testid="invoice-receipts" title="Record or see receipts on this invoice" onClick={() => setReceiptFor({ id: i.id, ref: numberOf(i), currency: i.currency ?? 'INR', total: Number(i.grand_total ?? i.total_inr ?? 0), party: i.party_name })}>
                            {isRksKind ? ((bal.get(i.id) as number) > 0.005 ? (payWords ? 'Record payment' : `Paid · due ${owedAmount(i.currency ?? 'INR', bal.get(i.id) as number)}`) : 'Payments') : payWords ? ((bal.get(i.id) as number) > 0.005 ? 'Record payment' : 'Payments') : <>Receipts{(bal.get(i.id) as number) > 0.005 ? ` · due ${owedAmount(i.currency ?? 'INR', bal.get(i.id) as number)}` : i.doc_kind === 'Proforma' ? ' · settled' : ' · paid'}</>}
                          </button>
                        )}
                        {payWords && (bal.get(i.id) ?? 0) > 0.005 && <span className="whitespace-nowrap text-[12px] text-muted" data-testid="invoice-due">Due {i.currency && i.currency !== 'INR' ? `${i.currency} ` : ''}{owedAmount(i.currency ?? 'INR', bal.get(i.id) as number)}</span>}
                        {/* 2060 (Ameya 20 Dec): Make Receipt, to the right of Paid / Payments, for a paid Tax Invoice */}
                        <MakeReceiptButton invoiceId={i.id} docKind={i.doc_kind} status={i.status} compact />
                        {i.zoho_invoice_id
                          ? <a href="https://books.zoho.in/app" target="_blank" rel="noreferrer" className="text-heading hover:underline">Zoho ↗</a>
                          : i.locked_at && (!isRksKind || (mayPush && i.doc_kind === 'Tax Invoice')) && <button className="font-semibold text-primary hover:underline" onClick={() => setEditor({ id: i.id, docType: k === 'all' || k === 'purchase' ? 'sales' : k })}>Link to Zoho</button>}
                        {mayAdminDelete && i.locked_at && i.type === 'AR' && <button type="button" data-testid="admin-delete-invoice" className="font-semibold text-red-600 hover:underline" title="Admin: delete this invoice (with a reason)" onClick={() => setDeleteFor(i.id)}>Delete</button>}
                      </span>
                    ) : <span className="text-xs text-muted">{i.zoho_invoice_id ? <a href="https://books.zoho.in/app" target="_blank" rel="noreferrer" className="hover:underline">Zoho ↗</a> : '—'}</span>}
                  </td>
                </tr>
                {tab === 'all' && purchases.filter((d) => firstSale(d) === i.id).map((d) => buyRow(d, true))}
                </Fragment>
              )
            })}
            {(tab === 'all' || tab === 'purchase') && purchases.filter((d) => tab === 'purchase' || !firstSale(d)).map((d) => buyRow(d, false))}
            {(tab === 'all' || tab === 'debit_note') && <AgentNoteRows notes={agentNotes} docsCol={docsCol} cols={docsCol ? 10 : 9} />}
            {(got.failed || buysFailed) && <tr><td colSpan={docsCol ? 10 : 9} className="py-2"><ReadFailed old={(got.of !== null && !got.failed) || shown.length > 0} what={got.failed ? 'The invoices' : 'The purchases'} again={() => Promise.all([got.failed ? load() : null, buysFailed ? buysAgain() : null])} /></td></tr>}
            {(booking?.id ?? ff?.id) && got.of === null && !got.failed && <tr data-testid="invoices-loading"><td colSpan={docsCol ? 10 : 9} className="p-3"><Loading rows={2} /></td></tr>}
            {got.of !== null && !got.failed && !buysFailed && shown.length === 0 && !(noteN > 0 && (tab === 'all' || tab === 'debit_note')) && !(purchaseDocs > 0 && (tab === 'all' || tab === 'purchase')) && <tr><td colSpan={docsCol ? 10 : 9}><EmptyState title="No invoices or bills here yet" hint="Use + Add above to raise an invoice or record a vendor bill for this booking." /></td></tr>}
          </tbody>
        </table>
      </div>
      {nvBank && <BookingBankLines bookingId={booking!.id} again={buys} />}
    </Card>
  )
}
