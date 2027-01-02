import { askedOf } from '../lib/invoiceApprovalStates'
import { zohoLateWords } from '../lib/zohoLateWords'
import { useViewCount } from '../components/list/SaveView'
import { Pager, usePaging } from '../components/list/Pager'
import { ColumnChooser } from '../components/list/ColumnChooser'
import { PageHeader } from '../components/ui/PageHeader'
import { InTabContext } from '../components/ui/inTab'
import { ReeferLocals } from '../components/invoicing/ReeferLocals'
import { ZohoLastRun } from '../components/invoicing/ZohoLastRun'
import { useSavedColumns } from '../components/list/useSavedColumns'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useStepState, useTabStep } from '../lib/historyStep'
import { FileText, Receipt, Landmark, Plug, RefreshCw, Search, FileSpreadsheet } from 'lucide-react'
import { Card } from '../components/ui/Card'
import { RecycleList } from '../components/invoicing/RecycleList'
import { Button } from '../components/ui/Button'
import { StatKpi } from '../components/ui/StatKpi'
import { CsvButton } from '../components/ui/CsvButton'
import { Badge } from '../components/ui/Badge'
import { Pill, type PillTone } from '../components/ui/Pill'
import { FilterChips } from '../components/ui/FilterChips'
import { supabase } from '../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useDataStore } from '../store/useDataStore'
import { INVOICE_TONE as STATUS_TONE } from '../lib/statusTone'
import { fmtDate } from '../lib/dates'
import { useCompanyKind, useFfKind } from '../lib/company'
import { featureOn, useFeature } from '../lib/features'
import { KlToInvoiceCard, useKlToInvoice } from '../components/finance/KlToInvoice'
import { useAccess } from '../lib/access'
import * as kpi from '../lib/kpi'
import { Loading } from '../components/ui/Loading'
import { ReadFailed } from '../components/ui/ReadFailed'
import { ReceiptsDialog, type ReceiptInvoice } from '../components/invoicing/ReceiptsDialog'
import { ZohoBillMatches, ZohoPaymentQueue } from '../components/invoicing/ZohoSuggestions'
import { ZohoBankMatching } from '../components/invoicing/ZohoBankMatching'
import { FxRatesPage } from '../components/finance/FxRatesPage'
import { ZohoSyncPage } from '../components/finance/ZohoSyncPage'
import { InvoiceCounts, type CountTile } from '../components/finance/InvoiceCounts'
import { customersOwe, overdueHere } from '../lib/customersOwe'
import { NOT_OWED_YET, proformaState } from '../lib/proformaState'
import { owedAmount } from '../lib/outstandingByCustomer'
import { useZohoLate, ZohoNotBookedCard } from '../components/finance/ZohoNotBooked'
import { FreightNotRaisedCard, useFreightNotRaised } from '../components/finance/FreightNotRaised'
import { SalesYetToMakeCard, stillToBill, useSalesYetToMake } from '../components/finance/SalesYetToMake'
import { salesNeed } from '../lib/myWork'
import { TdsPendingCard, useTdsPending } from '../components/finance/TdsPending'
import { ToDoLine } from '../components/finance/ToDoLine'
import { downloadXlsx, sheetBrand } from '../lib/dsrDownload'
import { useCompanyBrand } from '../lib/useCompanyBrand'
import { Tabs } from '../components/ui/Tabs'
import { AgeingPage } from './AgeingPage'
import { OwedNote } from '../components/ops/OwedNote'
import { PayablesPage } from './PayablesPage'
import { RksInvoiceReports } from '../components/invoicing/RksInvoiceReports'
import { useSearchParams } from 'react-router-dom'
import { PF_TO_PAY } from '../lib/myWork'
import { DocsMissingCell } from '../components/invoicing/DocsMissing'
import { containerShort } from '../lib/containerLabel'
import { docsMissingFor, docsMissingTarget, docsTabHref, type DocsMissingRow } from '../lib/docsMissing'
import { AgentDebitNoteDialog } from '../components/soa/AgentDebitNote'
import { InvoiceFromInvoicing, NewInvoiceButton, PurchasesTab, type OpenInvoice } from '../components/invoicing/InvoicingNew'
import { useBackState } from '../lib/backState'
import { useIsAdmin } from '../components/finance/shared'
import { loadAgentNotes, openAgentNoteRow, type AgentNoteRow } from '../lib/agentNotes'
import { approvalStates, type ApprovalState } from '../lib/invoiceApprovals'

/**
 * Accounts (called Invoicing at RKS).
 *
 * One list of every invoice raised from a booking or shipment: Proformas, Tax Invoices, Credit and Debit Notes and
 * purchase invoices, with filters. The books themselves are Zoho's (the ERP raises, Zoho keeps), so there are no
 * receipts, ledger or GST screens here; the only Zoho thing shown is each invoice's status in Zoho, read-only.
 * The number opens the booking or shipment the invoice belongs to.
 */

type InvoiceRow = {
  id: string
  invoice_no: string | null
  erp_ref: string | null
  type: 'AR' | 'AP'
  doc_kind: string
  status: string
  invoice_date: string
  party_name: string | null
  currency: string
  grand_total: number | null
  total_inr: number
  tax_treatment: string
  zoho_invoice_id: string | null
  zoho_status: string | null
  booking_id: string | null
  ff_shipment_id: string | null
  is_test: boolean
  due_date?: string | null
  locked_at?: string | null
  made_in_erp?: boolean
  /** a debit note to an agent: it lives on the agent's SOA, not with the invoices, and stands in this list for Admins only */
  note?: AgentNoteRow
}
/** Such a note as a row of the list. It counts in no tile, no balance and no Zoho figure. */
const noteRow = (n: AgentNoteRow): InvoiceRow => ({ id: n.id, invoice_no: n.no, erp_ref: null, type: 'AR', doc_kind: 'Debit Note', status: n.cancelled ? 'Cancelled' : ON_SOA, invoice_date: n.date, party_name: n.agent, currency: n.currency, grand_total: n.amount, total_inr: 0, tax_treatment: 'NON_GST', zoho_invoice_id: null, zoho_status: null, booking_id: null, ff_shipment_id: null, is_test: false, note: n })
const ON_SOA = 'On SOA'

/** Sum of grand totals in each invoice's own currency. Two currencies are never added together. */
const byCurrency = (rows: { currency: string; grand_total: number | null }[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const r of rows) out[r.currency] = Math.round(((out[r.currency] ?? 0) + Number(r.grand_total ?? 0)) * 100) / 100
  return out
}



const TREATMENT_LABEL: Record<string, string> = {
  IGST: 'IGST',
  CGST_SGST: 'CGST + SGST',
  ZERO_RATED_LUT: 'Zero-rated (LUT)',
  EXEMPT: 'Exempt',
  NON_GST: 'Non-GST',
}

const KIND_FILTERS = ['All', 'Proforma', 'Tax Invoice', 'Credit Note', 'Debit Note', 'Purchase'] as const
const ZOHO_FILTERS = ['All', 'Not in Zoho', 'Draft', 'Sent', 'Paid'] as const

const kindOf = (r: InvoiceRow) => (r.type === 'AP' ? 'Purchase' : r.doc_kind)
const zohoWord = (r: InvoiceRow) => (!r.zoho_invoice_id ? 'Not in Zoho' : r.zoho_status || 'Draft')

// #96: one type control. A Proforma is its own type, never "Sales" (it bills nothing yet).
const TYPE_CHIPS = KIND_FILTERS
const typeOf = (r: InvoiceRow): Exclude<(typeof KIND_FILTERS)[number], 'All'> =>
  r.type === 'AP' ? 'Purchase' : (['Proforma', 'Tax Invoice', 'Credit Note', 'Debit Note'] as const).find((k) => k === r.doc_kind) ?? 'Tax Invoice'
const TYPE_TONE: Record<string, PillTone> = { Proforma: 'nu', 'Tax Invoice': 'ok', Purchase: 'in', 'Debit Note': 'wa', 'Credit Note': 'er' }
// #96: the Status filter lists every status an invoice can have, not only the ones on screen
const ALL_STATUSES = ['Draft', 'Pending approval', 'Approved', 'Zoho synced', 'Emailed', 'Unpaid', 'Partially paid', 'Payment awaiting approval', 'Overdue', 'Paid', 'Cancelled', 'Void']

/**
 * Final decisions (14 Dec): the RKS Status filter is cut to 7. Each invoice falls in exactly one, read from its status, its due date and
 * (for issued sales documents) the balance still owed after receipts. "Payment awaiting approval" is no longer a step (no approvals for
 * any invoicing step), so such invoices fall in Unpaid or Part paid by their balance.
 */
// kr/066: a proforma says where its approval and its money stand (proformaState), so an approved one is never called Draft
const RKS_STATUSES = ['Draft', 'Not sent for approval', 'Pending approval', 'Rejected', 'Unpaid', 'Part paid', 'Overdue', 'Paid', 'Credit note', 'Cancelled'] as const
type RksStatus = (typeof RKS_STATUSES)[number]
const RKS_TONE: Record<RksStatus, string> = { Draft: 'Draft', 'Not sent for approval': 'Draft', 'Pending approval': 'Pending approval', Rejected: 'Overdue', Unpaid: 'Unpaid', 'Part paid': 'Partially paid', Overdue: 'Overdue', Paid: 'Paid', 'Credit note': 'Credit note', Cancelled: 'Cancelled' }
function rksStatus(r: InvoiceRow, balance: number | undefined, today: string): RksStatus {
  if (r.status === 'Cancelled' || r.status === 'Void') return 'Cancelled'
  if (r.status === 'Draft') return 'Draft'
  if (r.status === 'Pending approval') return 'Pending approval'
  if (r.type === 'AR' && r.doc_kind === 'Credit Note') return 'Credit note' // the customer does not owe it: never Unpaid or Overdue
  const total = Number(r.grand_total ?? r.total_inr ?? 0)
  if (r.status === 'Paid' || (balance !== undefined && balance <= 0.005)) return 'Paid'
  if (r.status === 'Overdue' || (r.due_date && r.due_date < today)) return 'Overdue'
  if (r.status === 'Partially paid' || (balance !== undefined && balance < total - 0.005)) return 'Part paid'
  return 'Unpaid'
}
/** A credit note takes away: in the list, its totals and the Excel. */
const signOf = (r: InvoiceRow) => (r.type === 'AR' && r.doc_kind === 'Credit Note' ? -1 : 1)
const istToday = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)
/** Final decisions: the date filter (This month, Last month, a custom range), on the invoice date. */
type DateRange = 'any' | 'this' | 'last' | 'custom'
function monthBounds(which: 'this' | 'last', today: string): [string, string] {
  const [y, m] = today.split('-').map(Number)
  const d = which === 'this' ? new Date(Date.UTC(y, m - 1, 1)) : new Date(Date.UTC(y, m - 2, 1))
  const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0))
  return [d.toISOString().slice(0, 10), end.toISOString().slice(0, 10)]
}

const selectCls = 'rounded-input border border-border bg-surface px-2.5 py-1.5 text-xs text-text focus:border-primary focus:outline-none'

export function AccountsPage() {
  const [rows, setRows] = useState<InvoiceRow[]>([])
  const [loading, setLoading] = useState(true), [failed, setFailed] = useState(false)
  const seesNotes = useIsAdmin()
  const [notes, setNotes] = useState<InvoiceRow[]>([])
  const [editNote, setEditNote] = useState<string | null>(null)
  const [q, setQ] = useBackState('accounts.q', '')
  // card review (20 Dec): a Home card can open the list on one type (?type=Proforma)
  const [typeChip, setTypeChip] = useBackState<(typeof TYPE_CHIPS)[number]>('accounts.typeChip', () => {
    const t = new URLSearchParams(window.location.search).get('type')
    return (TYPE_CHIPS as readonly string[]).includes(t ?? '') ? (t as (typeof TYPE_CHIPS)[number]) : 'All'
  })
  // A28: Home opens the list on one status (?status=Not sent for approval)
  const [status, setStatus] = useBackState('accounts.status', () => { const s = new URLSearchParams(window.location.search).get('status'); return s && ([...RKS_STATUSES, PF_TO_PAY] as string[]).includes(s) ? s : 'All' })
  const [zoho, setZoho] = useBackState<(typeof ZOHO_FILTERS)[number]>('accounts.zoho', 'All')
  const [showTest, setShowTest] = useBackState('accounts-page.showTest', false)
  const [range, setRange] = useBackState<DateRange>('accounts.range', 'any')
  const [from, setFrom] = useBackState('accounts.from', '')
  const [to, setTo] = useBackState('accounts.to', '')
  // card review (20 Dec): the Home "Unbilled shipments" card opens this list on its tile (?tile=unbilled)
  const [tile, setTile] = useBackState<CountTile | null>('accounts.tile', () => (new URLSearchParams(window.location.search).get('tile') === 'unbilled' ? 'unbilled' : null))
  const [xlsMsg, setXlsMsg] = useState('')
  const brandLogo = useCompanyBrand().logoUrl
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const isAdmin = (viewAs ?? user?.role) === 'admin'
  const access = useAccess()
  const companies = useAuthStore((s) => s.companies)
  const activeCompanyId = useAuthStore((s) => s.activeCompanyId)
  const company = companies.find((c) => c.id === activeCompanyId)
  const companyKind = useFfKind()
  // sweep item 9: at Kinetic the Unbilled card also counts NVOCC bookings with no Tax Invoice
  const kineticCo = useCompanyKind() === 'kinetic'
  const rksCoOnly = useCompanyKind() === 'rks'
  // F165: one line of to-dos in place of the large cards, at Kinetic too (switch money_screens)
  const lineOn = useFeature('money_screens')
  // B4: invoices of the old ERP count as paid at Kinetic
  const oldPaid = useFeature('owed_one_figure') && kineticCo
  // Siddharth, 21 Dec ("make Kinetic match RKS in full"): the freight-not-raised card, Zoho not booked and the counts
  // route show at Kinetic too. Deleted invoices stay where they are at Kinetic (the RKS Bin restore is RKS-only in the database).
  const rksInvoicing = useCompanyKind() !== 'fedrex'
  // Redesign screen 17 (RKS): Invoices, Exchange rates, Zoho sync, Deleted.
  const [sp, setSp] = useSearchParams()
  const hubTab = companyKind === 'rks' ? (sp.get('tab') ?? 'invoices') : 'invoices'
  // 23 Dec (Siddharth): invoices, purchases and notes start here too, with a booking or without one; ?invoice= opens one that has no booking
  // 24 Dec (Siddharth): an opened invoice is a step in the history, so Back returns to this list and not to Home
  const [stepOpen, setOpened] = useStepState<OpenInvoice>('invoice', (o) => !!o.id)
  const [addBuy, setAddBuy] = useState(false)
  const wanted = sp.get('invoice')
  const canOpenHere = companyKind === 'rks' && rksInvoicing
  const opened = useMemo<OpenInvoice | null>(() => stepOpen ?? (canOpenHere && wanted ? { id: wanted, docType: 'sales' } : null), [stepOpen, canOpenHere, wanted])
  const openHere = (r: InvoiceRow) => canOpenHere && !!r.made_in_erp && !r.booking_id && !r.ff_shipment_id
  const goTab = useTabStep()
  const setHubTab = (t: string) => goTab(new URLSearchParams(t === 'invoices' ? {} : { tab: t }))
  const [deletedCount, setDeletedCount] = useState<number | null>(null) // G6: shown on the button
  useEffect(() => { if (companyKind === 'rks') void Promise.resolve(supabase.rpc('list_deleted_invoices')).then(({ data }) => setDeletedCount(Array.isArray(data) ? data.length : null)) }, [companyKind, hubTab])
  // RKS: what is still owed on each Tax Invoice after receipts and TDS (E1.5)
  const [bal, setBal] = useState<Map<string, number>>(new Map())
  // Marked Paid (or paid in Zoho) with no payment entered here: nothing is owed on it, and the list says why the payments do not add up
  const [noReceipt, setNoReceipt] = useState<Set<string>>(new Set())
  // What is still open on a proforma: it is no invoice yet, so under the list it stands apart from the tax invoices
  const [pfBal, setPfBal] = useState<Map<string, number>>(new Map())
  // F62: the overdue ones by the rule every screen uses, unpaid proformas too; null at the other companies or when it cannot be read
  const [late, setLate] = useState<Map<string, number> | null>(null)
  const [receiptFor, setReceiptFor] = useStepState<ReceiptInvoice>('receipt', () => false)
  const [dm, setDm] = useState<Map<string, DocsMissingRow>>(new Map())
  // 22 Dec (SQL 2660, RKS): invoices with the three approvers; the list calls them "Pending approval"
  const [appr, setAppr] = useState<Map<string, ApprovalState>>(new Map())
  const numberShown = (r: InvoiceRow) => (r.erp_ref ?? r.invoice_no ?? '')
  const bookings = useDataStore((s) => s.bookings)
  const ffShipments = useDataStore((s) => s.ffShipments)
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const noJobs = useDataStore((s) => (s.ffFailed && !s.ffShipments.length) || (kineticCo && s.bookingsFailed && !s.bookings.length))

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    let query = supabase
      .from('invoices')
      .select(
        'id, invoice_no, erp_ref, type, doc_kind, status, invoice_date, party_name, currency, grand_total, total_inr, tax_treatment, zoho_invoice_id, zoho_status, booking_id, ff_shipment_id, is_test, due_date, locked_at, made_in_erp',
      )
      .order('invoice_date', { ascending: false })
      .limit(500)
    if (activeCompanyId) query = query.eq('tenant_id', activeCompanyId)
    const { data, error } = await query
    setFailed(!!error)
    // the rows read before stay; nothing read is never shown as nothing there
    if (error) { setLoading(false); return }
    const list = (data as InvoiceRow[]) ?? []
    setRows(list)
    setNotes(seesNotes && companyKind === 'rks' && activeCompanyId ? (await loadAgentNotes(activeCompanyId, kineticCo)).map(noteRow) : [])
    if (featureOn('owed_one_figure')) void customersOwe(true).then((o) => setLate(overdueHere(o, istToday())))
    else setLate(null)
    if (companyKind === 'rks') {
      // BUG-2: issued Debit Notes take receipts too
      // an old paid one carries no balance and is not in "owed" under the list
      const ids = list.filter((r) => r.type === 'AR' && !(oldPaid && r.made_in_erp === false) && (r.doc_kind === 'Tax Invoice' || (r.doc_kind === 'Debit Note' && !['Draft', 'Cancelled', 'Void'].includes(String(r.status ?? ''))))).map((r) => r.id)
      if (ids.length) {
        const { data: b } = await supabase.rpc('invoice_balances', { p_ids: ids })
        const paid = new Set(list.filter((r) => r.status === 'Paid').map((r) => r.id)), got = ((b as { invoice_id: string; balance: number }[]) ?? []).map((x) => ({ id: x.invoice_id, left: Number(x.balance) }))
        setBal(new Map(got.map((x) => [x.id, paid.has(x.id) ? 0 : x.left])))
        setNoReceipt(new Set(got.filter((x) => paid.has(x.id) && x.left > 0.005).map((x) => x.id)))
      } else { setBal(new Map()); setNoReceipt(new Set()) }
      // 1530 (change 10): the Docs missing check on each open sales proforma raised on a booking
      // 1750: at Kinetic, NVOCC proformas (booking, no freight job) too; the database answers for them once 1750 is applied
      const pf = list.filter((r) => r.type === 'AR' && r.doc_kind === 'Proforma' && (!!r.ff_shipment_id || (kineticCo && !!r.booking_id)) && !r.locked_at && !['Cancelled', 'Void'].includes(String(r.status ?? ''))).map((r) => r.id)
      setDm(pf.length ? await docsMissingFor(pf) : new Map())
      const made = list.filter((r) => r.type === 'AR' && r.doc_kind === 'Proforma' && r.made_in_erp && !r.locked_at && !['Cancelled', 'Void'].includes(String(r.status ?? ''))).map((r) => r.id)
      setPfBal(made.length ? new Map((((await supabase.rpc('invoice_balances', { p_ids: made })).data as { invoice_id: string; balance: number }[]) ?? []).map((x) => [x.invoice_id, Number(x.balance)])) : new Map())
      // SQL 2807: Kinetic invoices (freight jobs and NVOCC bookings) go through the same approvals as RKS
      setAppr(rksCoOnly || kineticCo ? await approvalStates(list.filter((r) => r.type === 'AR' && !r.locked_at && (!r.booking_id || !!r.ff_shipment_id || kineticCo)).map((r) => r.id)) : new Map())
    }
    setLoading(false)
  }, [activeCompanyId, companyKind, kineticCo, rksCoOnly, oldPaid, seesNotes])

  useEffect(() => {
    void load()
    void fetchBookings()
    void fetchFfShipments()
  }, [load, fetchBookings, fetchFfShipments])
  // Final decisions: no Refresh button; the list updates by itself (every minute while the page is open, and when you come back to the tab)
  useEffect(() => {
    if (companyKind !== 'rks') return
    const again = () => { if (document.visibilityState === 'visible') void load(true) }
    const t = window.setInterval(again, 60000)
    document.addEventListener('visibilitychange', again)
    window.addEventListener('focus', again)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', again); window.removeEventListener('focus', again) }
  }, [companyKind, load])

  // Siddharth, 24 Dec: how many containers the invoice's booking has, like 15X20
  const containersOf = useCallback((r: InvoiceRow): string => {
    if (r.note) return r.note.boxes
    const f = r.ff_shipment_id ? ffShipments.find((x) => x.dbId === r.ff_shipment_id || x.id === r.ff_shipment_id) : undefined
    if (f) return containerShort({ count: f.numberOfContainers, types: f.containerTypes, size: f.sizeOfContainer, type: f.containerType })
    const b = r.booking_id ? bookings.find((x) => x.dbId === r.booking_id) : undefined
    return b ? containerShort({ count: b.containerQty, size: b.containerType }) : ''
  }, [bookings, ffShipments])

  // The booking or shipment an invoice was raised from. Final decisions: the invoice number opens that invoice (with its PDF) on the
  // booking's Invoicing tab (`invoice` = its id), and the booking number opens the booking itself.
  const sourceOf = useCallback(
    (r: InvoiceRow): { ref: string; path: string; invoicePath: string } | null => {
      if (r.booking_id) {
        const b = bookings.find((x) => x.dbId === r.booking_id)
        if (b) return { ref: b.bookingRef, path: `/nvocc/${b.id}`, invoicePath: `/nvocc/${b.id}` }
      }
      if (r.ff_shipment_id) {
        const f = ffShipments.find((x) => x.dbId === r.ff_shipment_id || x.id === r.ff_shipment_id)
        if (f) return { ref: f.ref, path: `/freight/${f.id}`, invoicePath: `/freight/${f.id}?tab=invoicing&invoice=${r.id}` }
      }
      return null
    },
    [bookings, ffShipments],
  )

  // Test rows are hidden unless an Admin asks to see them; nothing below (list, cards, export) counts them otherwise.
  const live = useMemo(() => rows.filter((r) => showTest || !r.is_test), [rows, showTest])
  const hiddenTest = rows.length - rows.filter((r) => !r.is_test).length
  const rks = companyKind === 'rks'
  const today = istToday()
  const statusOf = useCallback((r: InvoiceRow): string => r.note ? r.status : (rks ? proformaState(r, pfBal.get(r.id), askedOf(appr, r.id), today) : null) ?? (rks ? (appr.get(r.id)?.request?.status === 'Waiting' && r.status !== 'Cancelled' ? 'Pending approval' : rksStatus(r, bal.get(r.id), today)) : r.status), [rks, bal, pfBal, today, appr])
  // the money still to come on a proforma the customer can pay; one with no approval owes nothing yet
  const pfLeft = useCallback((r: InvoiceRow): number | undefined => (pfBal.has(r.id) && !NOT_OWED_YET.includes(statusOf(r)) ? pfBal.get(r.id) : undefined), [pfBal, statusOf])
  const statuses = useMemo(() => (rks ? ['All', ...RKS_STATUSES, PF_TO_PAY, ...(notes.length ? [ON_SOA] : [])] : ['All', ...ALL_STATUSES, ...Array.from(new Set(live.map((r) => r.status))).filter((x) => !ALL_STATUSES.includes(x)).sort()]), [live, rks, notes])
  const [dFrom, dTo] = range === 'this' || range === 'last' ? monthBounds(range, today) : range === 'custom' ? [from, to] : ['', '']

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const [mFrom, mTo] = monthBounds('this', today)
    const list = notes.length ? [...notes, ...live].sort((a, b) => (b.invoice_date ?? '').slice(0, 10).localeCompare((a.invoice_date ?? '').slice(0, 10))) : live
    return list.filter((r) => {
      if (r.note && (tile || zoho !== 'All')) return false
      if (typeChip !== 'All' && typeOf(r) !== typeChip) return false
      if (status === PF_TO_PAY ? !(r.doc_kind === 'Proforma' && ['Unpaid', 'Overdue', 'Part paid'].includes(statusOf(r))) : status !== 'All' && statusOf(r) !== status) return false
      if (zoho !== 'All' && zohoWord(r) !== zoho) return false
      if (dFrom && (r.invoice_date ?? '') < dFrom) return false
      if (dTo && (r.invoice_date ?? '').slice(0, 10) > dTo) return false
      // a tile picked above the list (the same rules the tile counts by)
      if (tile === 'raised' && !(r.type === 'AR' && r.doc_kind === 'Tax Invoice' && r.status !== 'Draft' && !['Cancelled', 'Void'].includes(r.status) && r.invoice_date >= mFrom && r.invoice_date.slice(0, 10) <= mTo)) return false
      if (tile === 'overdue' && !(late ? late.has(r.id) : r.type === 'AR' && r.doc_kind !== 'Credit Note' && !['Cancelled', 'Void', 'Paid', 'Draft'].includes(r.status) && (r.status === 'Overdue' || (!!r.due_date && r.due_date < today)))) return false
      if (tile === 'waiting' && !(r.type === 'AR' && !['Cancelled', 'Void'].includes(r.status) && !r.zoho_invoice_id && !!r.locked_at)) return false
      if (!needle) return true
      const src = sourceOf(r)
      return [r.invoice_no, r.erp_ref, r.party_name, src?.ref, ...(r.note?.bookings.map((b) => b.ref) ?? [])].some((v) => (v ?? '').toLowerCase().includes(needle))
    })
  }, [live, notes, q, typeChip, status, zoho, sourceOf, statusOf, dFrom, dTo, tile, today, late])
  useViewCount(loading ? null : shown.length)
  // Final decisions: a totals line under the list, the filtered totals per currency (never two currencies added), Admin only
  const totals = useMemo(() => {
    const o: Record<string, { total: number; owed: number; pf: number }> = {}
    for (const r of shown) {
      if (r.status === 'Cancelled' || r.status === 'Void') continue
      const t = (o[r.currency] ??= { total: 0, owed: 0, pf: 0 })
      t.total += signOf(r) * Number(r.grand_total ?? r.total_inr ?? 0)
      if (bal.has(r.id)) t.owed += bal.get(r.id) as number
      t.pf += pfLeft(r) ?? 0
    }
    return Object.entries(o).sort(([a], [b]) => a.localeCompare(b))
  }, [shown, bal, pfLeft])

  const zohoLate = useZohoLate()
  // Ameya (21 Dec): freight invoices due 11 days before ETA at POD and not raised yet, RKS only
  const freightDue = useFreightNotRaised(rksInvoicing)
  const toMake = useSalesYetToMake(rksInvoicing), toConnect = (toMake ?? []).filter((r) => !salesNeed(r).make)
  const tdsDue = useTdsPending(rksInvoicing)
  const klBill = useKlToInvoice(kineticCo && lineOn)

  const paging = usePaging(shown, 'invoicing')
  // P3: Kind and Tax sit behind the Columns picker so the list fits one screen
  const COLS = [{ key: 'booking', label: 'Booking / shipment' }, ...(companyKind === 'rks' ? [{ key: 'containers', label: 'Containers' }] : []), { key: 'date', label: 'Date' }, { key: 'party', label: 'Party' }, { key: 'kind', label: 'Kind' }, { key: 'tax', label: 'Tax' }, { key: 'total', label: 'Total' }, { key: 'status', label: 'Status' }, ...(companyKind === 'rks' ? [{ key: 'balance', label: 'Balance' }, { key: 'docs', label: 'Docs missing' }] : []), { key: 'zoho', label: 'Zoho' }]
  const [visible, setVisible] = useSavedColumns('invoicing', COLS.map((c) => c.key), COLS.map((c) => c.key).filter((k) => k !== 'kind' && k !== 'tax'), ['containers'])
  const show = (k: string) => visible.includes(k)
  // 1530: Docs missing follows the Columns picker, and always shows on the Proforma filter (a saved column set from before has no such column)
  const showDocs = companyKind === 'rks' && (show('docs') || typeChip === 'Proforma')
  const sales = useMemo(() => live.filter((r) => r.type === 'AR'), [live])
  const kpis = useMemo(
    () => ({
      invoices: sales.length,
      billed: kpi.sumInr(sales.filter((r) => r.status !== 'Cancelled' && r.status !== 'Void')),
      outstanding: kpi.sumInr(kpi.openSalesInvoices(sales)),
      unsynced: kpi.notInZoho(live).length,
      // RKS (D4.1): totals per currency, Tax Invoices only; a proforma is not billed yet
      billedBy: byCurrency(sales.filter((r) => r.doc_kind === 'Tax Invoice' && r.status !== 'Cancelled' && r.status !== 'Void')),
      outstandingBy: byCurrency(kpi.openSalesInvoices(sales).filter((r) => r.doc_kind === 'Tax Invoice' && !(oldPaid && r.made_in_erp === false)).map((r) => ({ currency: r.currency, grand_total: bal.has(r.id) ? bal.get(r.id) as number : r.grand_total }))),
    }),
    [sales, live, bal, oldPaid],
  )

  const csv = shown.map((r) => ({
    Number: numberShown(r),
    Booking: r.note ? r.note.bookings.map((b) => b.ref).join(', ') : sourceOf(r)?.ref ?? '',
    ...(companyKind === 'rks' ? { Containers: containersOf(r) } : {}),
    Date: fmtDate(r.invoice_date),
    Party: r.party_name ?? '',
    Kind: kindOf(r),
    Tax: TREATMENT_LABEL[r.tax_treatment] ?? r.tax_treatment,
    Currency: r.currency,
    Total: r.grand_total == null ? '' : signOf(r) * r.grand_total,
    'Total (INR)': r.total_inr == null ? '' : signOf(r) * r.total_inr,
    Status: statusOf(r),
    Zoho: r.note ? '' : zohoWord(r),
  }))
  // Final decisions: "Download invoices (CSV)" becomes "Download Excel", like the rest of the app (money columns are cut for those not allowed)
  const downloadExcel = async () => {
    setXlsMsg('')
    const keys = Object.keys(csv[0] ?? { Number: '' })
    const m = await downloadXlsx({
      title: 'Invoices', ...sheetBrand(company?.name ?? '', brandLogo), noGroups: true,
      heading: ['Invoices', `Date: ${fmtDate(today)}`],
      subtitle: [[typeChip !== 'All' && typeChip, status !== 'All' && `Status: ${status}`, zoho !== 'All' && `Zoho: ${zoho}`, (dFrom || dTo) && `Dates: ${dFrom ? fmtDate(dFrom) : '…'} to ${dTo ? fmtDate(dTo) : '…'}`, q && `Search: ${q}`].filter(Boolean).join(' · ') || 'All invoices'],
      cols: keys.map((k) => ({ label: k, group: '' })),
      rows: csv.map((r) => keys.map((k) => String((r as Record<string, unknown>)[k] ?? ''))),
    }, `invoices-${today}.xlsx`)
    if (m) setXlsMsg(m)
  }

  const statusBadge = (r: InvoiceRow) => { const b = <Badge tone={STATUS_TONE[rks ? RKS_TONE[statusOf(r) as RksStatus] ?? r.status : r.status] ?? 'neutral'} label={statusOf(r)} />; return r.note && !r.note.cancelled ? <Link to={r.note.soa} title="Open the SOA it is set off in"><Badge tone="info" label={ON_SOA} /></Link> : b }
  const mayEdit = (r: InvoiceRow) => r.note?.from === 'agent_debit_notes' && !r.note.cancelled // its SOA decides the rest when it is opened
  const openNote = async (n: AgentNoteRow) => { setXlsMsg(''); const bad = await openAgentNoteRow(n); if (bad) setXlsMsg(bad) }
  const noteLinks = (n: AgentNoteRow) => (n.bookings.length > 4 ? n.bookings.slice(0, 3) : n.bookings).map((b, i, few) => {
    const f = ffShipments.find((x) => x.dbId === b.id || x.ref === b.ref), k = f ? undefined : bookings.find((x) => x.dbId === b.id || x.bookingRef === b.ref), to = f ? `/freight/${f.id}` : k ? `/nvocc/${k.id}` : null
    return <span key={b.ref} className="block">{to ? <Link to={to} className="text-link hover:underline">{b.ref}</Link> : b.ref}{i < few.length - 1 ? <span className="sr-only">, </span> : few.length < n.bookings.length && <span className="block text-muted" title={n.bookings.slice(few.length).map((x) => x.ref).join(', ')}>and {n.bookings.length - few.length} more</span>}</span>
  })
  const title = companyKind === 'rks' ? 'Invoicing' : 'Accounts'
  // 20 Dec (page plan): old links to the moved RKS tabs land on their new pages
  if (opened) return <InvoiceFromInvoicing key={opened.id ?? opened.docType} open={opened} onClose={() => { if (stepOpen) setOpened(null); else { const next = new URLSearchParams(sp); next.delete('invoice'); setSp(next, { replace: true }) } void load(true) }} />
  if (rksCoOnly && hubTab === 'deleted') return <Navigate to="/settings?tab=bin" replace />
  return (
    <div className="space-y-5 [@media(max-height:768px)]:space-y-3">
      <PageHeader title={title} subtitle={companyKind === 'rks'
        // RKS (Ameya, 21 Dec): one line in the hero; the route card below it says the rest
        ? <ZohoLastRun />
        : <>
          Every invoice raised from a booking or shipment{company ? ` for ${company.name}` : ''}. Books are separate per
          company. The accounts themselves are kept in Zoho; the ERP only raises the documents and reads their status.
        </>}
        actions={<>
          {kineticCo && canOpenHere && <Link to="/port-invoices" className="inline-flex items-center rounded-btn border border-border bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-surface-head max-md:min-h-[40px]">Port invoices</Link>}
          {canOpenHere && <NewInvoiceButton onNote={() => void load(true)} onOpen={setOpened} onPurchase={() => { setHubTab('purchases'); setAddBuy(true) }} />}
          {companyKind !== 'rks' && (
            <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={14} /> {loading ? 'Loading…' : 'Refresh'}
            </Button>
          )}
        </>} />
      {editNote && <AgentDebitNoteDialog key={editNote} editId={editNote} onClose={(saved) => { setEditNote(null); if (saved) void load(true) }} />}

      {companyKind === 'rks' && (
        <>
          {failed && rows.length > 0 && <ReadFailed old what="The invoices" again={() => load(true)} />}
          {(failed && !rows.length) || noJobs
            ? <Card><ReadFailed what={failed ? 'The invoices' : 'The bookings'} again={() => Promise.all([failed ? load() : null, noJobs ? fetchFfShipments() : null, noJobs ? fetchBookings() : null])} /></Card>
            : <InvoiceCounts late={late} route={rksInvoicing} invoices={live} ffShipments={ffShipments} nvoccBookings={kineticCo ? bookings : undefined} active={tile} onPick={(t) => { setTile(t); if (t && t !== 'unbilled') setHubTab('invoices') }} />}
          <Tabs
            tabs={[
              { key: 'invoices', label: 'Invoices' },
              ...(canOpenHere ? [{ key: 'purchases', label: 'Purchases' }] : []),
              // #101: Receipts and ageing and Payables are tabs of Invoicing, not separate pages
              ...(access.can('acc.ageing.view') ? [{ key: 'ageing', label: 'Receipts and ageing' }] : []),
              ...(access.can('acc.payables.view') ? [{ key: 'payables', label: 'Payables' }] : []),
              // 1610: Invoice status and Outstanding by customer
              ...(isAdmin || access.can('acc.invoices.view') ? [{ key: 'reports', label: 'Reports' }] : []),
              // 20 Dec (page plan): Exchange rates stays here and on Home (Ameya); at RKS Deleted is in Settings > Bin and year close
              { key: 'fx', label: 'Exchange rates' },
              ...(isAdmin || access.can('acc.zoho.use') ? [{ key: 'zoho', label: 'Zoho sync' }] : []),
              ...(!rksCoOnly && (isAdmin || access.can('acc.invoice.restore.use')) ? [{ key: 'deleted', label: `Deleted${deletedCount ? ` ${deletedCount}` : ''}` }] : []),
            ]}
            active={hubTab}
            onChange={setHubTab}
          />
          {hubTab === 'purchases' && canOpenHere && <PurchasesTab adding={addBuy} onAdding={setAddBuy} onSales={(id) => setOpened({ id, docType: 'sales' })} />}
          {hubTab === 'ageing' && access.can('acc.ageing.view') && <div className="space-y-4"><OwedNote here="This page ages the tax invoices made here, and takes their payments." /><AgeingPage embedded /></div>}
          {/* Final decisions: the "Bank lines to match" card lives on the Receipts and ageing tab. Ameya (20 Dec): working Zoho tools stay where
              they are; only Zoho reports and cards are kept to Finance */}
          {hubTab === 'ageing' && access.can('acc.zoho.use') && <ZohoBankMatching />}
          {hubTab === 'ageing' && rks && access.can('acc.zoho.use') && <ZohoPaymentQueue />}
          {hubTab === 'payables' && access.can('acc.payables.view') && <PayablesPage embedded />}
          {hubTab === 'payables' && rks && access.can('acc.zoho.use') && <ZohoBillMatches />}
          {hubTab === 'reports' && (isAdmin || access.can('acc.invoices.view')) && <RksInvoiceReports />}
          {hubTab === 'fx' && <InTabContext.Provider value><FxRatesPage /></InTabContext.Provider>}
          {hubTab === 'zoho' && <ZohoSyncPage />}
          {hubTab === 'deleted' && <Card className="overflow-hidden"><RecycleList onRestored={() => void load()} /></Card>}
        </>
      )}
      {companyKind !== 'rks' && !(failed && !rows.length) && (
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatKpi label="Sales invoices" value={kpis.invoices} icon={<FileText size={17} />} />
        {(
          <>
            <StatKpi label="Billed (INR)" value={owedAmount('INR', kpis.billed)} icon={<Landmark size={17} />} />
            <StatKpi label="Outstanding (INR)" value={owedAmount('INR', kpis.outstanding)} icon={<Receipt size={17} />} />
          </>
        )}
        <StatKpi label="Not yet in Zoho" value={kpis.unsynced} icon={<Plug size={17} />} />
      </div>
      )}

      {hubTab === 'invoices' && <>
      {rksInvoicing && !lineOn && <>
        {!!toMake?.length && <SalesYetToMakeCard rows={toMake} />}
        <TdsPendingCard rows={tdsDue} />
        <FreightNotRaisedCard data={freightDue} />
        <ZohoNotBookedCard rows={zohoLate} />
      </>}
      {lineOn && <ToDoLine items={[
        ...(kineticCo ? ([['freight', 'freight'], ['nvocc', 'NVOCC']] as const).map(([k, word]) => { const l = stillToBill(toMake).filter((r) => (r.ff_id ? 'freight' : 'nvocc') === k)
          return l.length ? { key: `make-${k}`, n: l.length, text: `${word} ${l.length === 1 ? 'booking' : 'bookings'} with a vendor invoice but no sales invoice`, late: l.some((r) => r.days > 0), card: <SalesYetToMakeCard rows={l} /> } : null }) : []),
        !kineticCo && stillToBill(toMake).length ? { key: 'make', n: stillToBill(toMake).length, text: stillToBill(toMake).length === 1 ? 'sales invoice yet to be made' : 'sales invoices yet to be made', late: stillToBill(toMake).some((r) => r.days > 0), card: <SalesYetToMakeCard rows={stillToBill(toMake)} /> } : null,
        toConnect.length ? { key: 'connect', n: toConnect.length, text: `${toConnect.length === 1 ? 'booking' : 'bookings'} with line invoices to connect to a sales invoice`, late: false, card: <SalesYetToMakeCard rows={toConnect} /> } : null,
        freightDue?.rows.length ? { key: 'freight', n: freightDue.rows.length, text: freightDue.rows.length === 1 ? 'freight invoice not raised' : 'freight invoices not raised', late: freightDue.rows.some((r) => r.late > 0), card: <FreightNotRaisedCard data={freightDue} /> } : null,
        tdsDue?.length ? { key: 'tds', n: tdsDue.length, text: tdsDue.length === 1 ? 'TDS declaration pending' : 'TDS declarations pending', late: tdsDue.some((r) => r.days > 0), card: <TdsPendingCard rows={tdsDue} /> } : null,
        zohoLate?.length ? { key: 'zoho', n: zohoLate.length, text: zohoLateWords(zohoLate), late: zohoLate.some((r) => r.state === 'late'), card: <ZohoNotBookedCard rows={zohoLate} /> } : null,
        klBill?.detention.length ? { key: 'detention', n: klBill.detention.length, text: klBill.detention.length === 1 ? 'NVOCC booking with detention to invoice' : 'NVOCC bookings with detention to invoice', late: true, card: <KlToInvoiceCard title="Detention still to be invoiced" rows={klBill.detention} /> } : null,
        klBill?.repairs.length ? { key: 'repairs', n: klBill.repairs.length, text: klBill.repairs.length === 1 ? 'repair to recover' : 'repairs to recover', late: false, card: <KlToInvoiceCard title="Repairs still to be invoiced" rows={klBill.repairs} /> } : null,
      ]} />}
      <FilterChips options={TYPE_CHIPS} value={typeChip} onChange={setTypeChip} />

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <label className="relative min-w-[14rem] flex-1">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search number, party or booking"
              className="w-full rounded-input border border-border bg-surface py-1.5 pl-8 pr-3 text-xs text-text focus:border-primary focus:outline-none"
            />
          </label>
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={selectCls}>
            {statuses.map((s) => <option key={s} value={s}>{s === 'All' ? 'All statuses' : s}</option>)}
          </select>
          {rks && (
            <select aria-label="Invoice date" value={range} onChange={(e) => setRange(e.target.value as DateRange)} className={selectCls}>
              <option value="any">Any date</option>
              <option value="this">This month</option>
              <option value="last">Last month</option>
              <option value="custom">Custom range</option>
            </select>
          )}
          {rks && range === 'custom' && (
            <span className="flex items-center gap-1 text-xs text-muted">
              <input type="date" aria-label="From" value={from} onChange={(e) => setFrom(e.target.value)} className={selectCls} />
              to
              <input type="date" aria-label="To" value={to} onChange={(e) => setTo(e.target.value)} className={selectCls} />
            </span>
          )}
          {tile && tile !== 'unbilled' && (
            <button type="button" className="rounded-badge bg-surface-head px-2 py-1 text-xs text-text" onClick={() => setTile(null)} title="Clear the tile filter">
              {tile === 'raised' ? 'Tax invoices raised this month' : tile === 'overdue' ? 'Overdue' : 'Waiting for Zoho'} ✕
            </button>
          )}
          <select aria-label="Zoho status" value={zoho} onChange={(e) => setZoho(e.target.value as typeof zoho)} className={selectCls}>
            {ZOHO_FILTERS.map((z) => <option key={z} value={z}>{z === 'All' ? 'Any Zoho status' : `Zoho: ${z}`}</option>)}
          </select>
          {isAdmin && hiddenTest + (showTest ? rows.filter((r) => r.is_test).length : 0) > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} className="accent-acc" />
              Show test records
            </label>
          )}
          <ColumnChooser columns={COLS} visible={visible} onChange={setVisible} />
          {companyKind !== 'rks' && <CsvButton filename="invoices" rows={csv} />}
          {rks && access.can('acc.export.use') && (
            <Button variant="secondary" size="sm" disabled={!shown.length} onClick={() => void downloadExcel()}><FileSpreadsheet size={14} /> Download Excel</Button>
          )}
          {/* #97: deleted invoices live only on the Deleted tab (the filter-bar button is gone) */}
        </div>

        {loading ? (
          <Loading />
        ) : failed && !rows.length ? (
          companyKind === 'rks' ? <p className="px-5 py-12 text-center text-sm text-text">The invoices could not be read just now.</p> : <ReadFailed what="The invoices" again={() => load()} />
        ) : shown.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm text-text">{live.length === 0 ? 'No invoices yet.' : 'No invoice matches these filters.'}</p>
            {live.length === 0 && (
              <p className="mx-auto mt-1 max-w-lg text-xs text-muted">
                {canOpenHere ? 'Press + New to raise one, or raise it from a booking on its Invoicing tab.' : 'An invoice is raised from a booking or shipment, on its Invoicing tab, so it carries the booking, the party and the charge lines with it.'}
              </p>
            )}
          </div>
        ) : (
          <>
          <ul className="divide-y divide-row-line md:hidden">
            {paging.pageRows.map((r) => { const src = sourceOf(r); return (
              <li key={r.id} className="px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  {r.note ? <button type="button" className="min-h-[32px] font-mono text-[13px] font-semibold text-link" onClick={() => void openNote(r.note!)}>{r.note.no}</button> : src ? <Link to={src.invoicePath} className="font-mono text-[13px] font-semibold text-link">{numberShown(r) || '—'}</Link> : openHere(r) ? <button type="button" className="font-mono text-[13px] font-semibold text-link" onClick={() => setOpened({ id: r.id, docType: 'sales' })}>{numberShown(r) || '—'}</button> : <span className="font-mono text-[13px] font-semibold text-text">{numberShown(r) || '—'}</span>}
                  <Pill tone={TYPE_TONE[typeOf(r)]}>{r.note ? 'Agent Debit Note' : typeOf(r)}</Pill>
                </div>
                <p className="mt-1 truncate text-sm text-text">{r.party_name ?? '—'}</p>
                <div className="mt-1 flex items-center justify-between text-xs text-text-muted">
                  <span>{fmtDate(r.invoice_date)}{src ? <> · <Link to={src.path} className="text-acc">{src.ref}</Link></> : null}</span>
                  <span className="font-mono tabular-nums text-text">{r.currency} {owedAmount(r.currency, signOf(r) * Number(r.grand_total ?? r.total_inr))}</span>
                </div>
                <div className="mt-1.5 flex items-center gap-3">{statusBadge(r)}{mayEdit(r) && <button type="button" className="min-h-[40px] text-[13px] font-semibold text-link" onClick={() => setEditNote(r.id)}>Edit<span className="sr-only"> {r.note!.no}</span></button>}</div>
              </li>) })}
          </ul>
          <div className="sd-fit-list max-md:hidden">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">Number</th>
                  {show('booking') && <th className="px-3 py-3 font-medium">Booking / shipment</th>}
                  {companyKind === 'rks' && show('containers') && <th className="px-3 py-3 font-medium">Containers</th>}
                  {show('date') && <th className="px-3 py-3 font-medium">Date</th>}
                  {show('party') && <th className="px-3 py-3 font-medium">Party</th>}
                  {show('kind') && <th className="px-3 py-3 font-medium">Kind</th>}
                  {show('tax') && <th className="px-3 py-3 font-medium">Tax</th>}
                  {show('total') && <th className="px-3 py-3 text-right font-medium">Total</th>}
                  {show('status') && <th className="px-3 py-3 font-medium">Status</th>}
                  {companyKind === 'rks' && show('balance') && <th className="px-3 py-3 text-right font-medium">Balance</th>}
                  {showDocs && <th className="px-3 py-3 font-medium" title="Open proformas: what must be in before the Tax Invoice">Docs missing</th>}
                  {show('zoho') && <th className="px-5 py-3 font-medium">Zoho</th>}
                </tr>
              </thead>
              <tbody>
                {paging.pageRows.map((r) => {
                  const src = sourceOf(r)
                  const num = numberShown(r) || '—'
                  return (
                    <tr key={r.id} className="border-b border-border last:border-0 hover:bg-surface-head">
                      <td className="px-5 py-3 font-mono text-xs font-medium">
                        {r.note ? <button type="button" title="Open this debit note as a PDF" className="text-link hover:underline" onClick={() => void openNote(r.note!)}>{num}</button> : src ? <Link to={src.invoicePath} title="Open this invoice and its PDF" className="text-link hover:underline">{num}</Link> : openHere(r) ? <button type="button" title="Open this invoice and its PDF" className="text-link hover:underline" onClick={() => setOpened({ id: r.id, docType: 'sales' })}>{num}</button> : <span className="text-text">{num}</span>}
                        <Pill tone={TYPE_TONE[typeOf(r)]} className="ml-2 align-middle">{r.note ? 'Agent Debit Note' : typeOf(r)}</Pill>
                        {mayEdit(r) && <button type="button" className="ml-2 font-sans text-xs font-semibold text-link hover:underline" onClick={() => setEditNote(r.id)}>Edit<span className="sr-only"> {num}</span></button>}
                        {r.is_test && <span className="ml-2 rounded-badge bg-surface-head px-1.5 py-0.5 text-[9px] font-semibold uppercase text-muted">test</span>}
                      </td>
                      {show('booking') && <td className="px-3 py-3 font-mono text-xs">
                        {r.note?.bookings.length ? noteLinks(r.note) : src ? <Link to={src.path} className="text-link hover:underline">{src.ref}</Link> : <span className="text-muted">—</span>}
                      </td>}
                      {companyKind === 'rks' && show('containers') && <td className="whitespace-nowrap px-3 py-3 font-mono text-xs text-text">{containersOf(r) || <span className="text-muted">—</span>}</td>}
                      {show('date') && <td className="px-3 py-3 text-xs text-text-2">{fmtDate(r.invoice_date)}</td>}
                      {show('party') && <td className="px-3 py-3 text-xs text-text-2">{r.party_name ?? '—'}</td>}
                      {show('kind') && <td className="px-3 py-3 text-xs text-text-2">{kindOf(r)}</td>}
                      {show('tax') && <td className="px-3 py-3 text-xs text-text-2">{TREATMENT_LABEL[r.tax_treatment] ?? r.tax_treatment}</td>}
                      {show('total') && <td className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs text-text">
                        {r.currency} {owedAmount(r.currency, signOf(r) * Number(r.grand_total ?? r.total_inr))}
                      </td>}
                      {show('status') && <td className="px-3 py-3">{statusBadge(r)}</td>}
                      {companyKind === 'rks' && show('balance') && (
                        <td className="px-3 py-3 text-right text-xs">
                          {bal.has(r.id) ? (
                            <span className="inline-flex items-center justify-end gap-2">
                              <button className="font-mono text-link hover:underline" title="Payments on this invoice" onClick={() => setReceiptFor({ id: r.id, ref: numberShown(r) || r.id, currency: r.currency, total: Number(r.grand_total ?? r.total_inr), party: r.party_name })}>{r.currency} {owedAmount(r.currency, bal.get(r.id) as number)}</button>
                              {(bal.get(r.id) as number) > 0.005 && <button className="rounded-btn border border-line px-2 py-0.5 font-sans text-[11px] font-semibold text-heading hover:bg-surface-2" data-testid="list-paid" onClick={() => setReceiptFor({ id: r.id, ref: numberShown(r) || r.id, currency: r.currency, total: Number(r.grand_total ?? r.total_inr), party: r.party_name })}>{rksCoOnly ? 'Record payment' : 'Paid'}</button>}
                            </span>
                          ) : (pfLeft(r) ?? 0) > 0.005 ? (
                            <span className="inline-flex items-center justify-end gap-2" data-testid="list-pf-balance">
                              <button className="font-mono text-link hover:underline" title="Payments on this proforma" onClick={() => setReceiptFor({ id: r.id, ref: numberShown(r) || r.id, currency: r.currency, total: Number(r.grand_total ?? r.total_inr), party: r.party_name })}>{r.currency} {owedAmount(r.currency, pfLeft(r) as number)}</button>
                            </span>
                          ) : <span className="text-muted">—</span>}
                          {noReceipt.has(r.id) && <span className="block whitespace-nowrap text-[11px] text-text-muted" data-testid="paid-no-receipt">No payment entered here</span>}
                        </td>
                      )}
                      {showDocs && <td className="px-3 py-3">{r.doc_kind === 'Proforma' && r.type === 'AR' && !r.locked_at ? <DocsMissingCell row={dm.get(r.id)} to={docsTabHref(docsMissingTarget({ ffId: r.ff_shipment_id, bookingId: r.booking_id, kinetic: false }))} /> : <span className="text-xs text-muted">—</span>}</td>}
                      {show('zoho') && <td className="px-5 py-3 text-xs">
                        {r.zoho_invoice_id ? <Badge tone={STATUS_TONE[r.zoho_status ?? ''] ?? 'info'} label={zohoWord(r)} /> : <span className="text-muted">{r.note ? '—' : 'Not in Zoho'}</span>}
                      </td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pager p={paging} />
          {rks && isAdmin && totals.length > 0 && (
            <p className="border-t border-border px-5 py-2.5 text-xs text-text-muted" data-testid="invoice-totals">
              <span className="font-medium text-text">Totals of this list</span>{' '}
              {totals.map(([cur, t]) => <span key={cur} className="ml-3 font-mono tabular-nums">{cur} {owedAmount(cur, t.total)}{t.owed > 0.005 || t.pf > 0.005 ? ` (${[t.owed > 0.005 && `owed on invoices ${owedAmount(cur, t.owed)}`, t.pf > 0.005 && `proformas still to be paid ${owedAmount(cur, t.pf)}`].filter(Boolean).join(', ')})` : ''}</span>)}
              <span className="ml-3">· cancelled left out · Admin only</span>
            </p>
          )}
          </>
        )}
      </Card>
      </>}
      {kineticCo && hubTab === 'invoices' && <ReeferLocals />}
      {xlsMsg && <p className="text-xs text-danger">{xlsMsg}</p>}
      {receiptFor && <ReceiptsDialog invoice={receiptFor} onClose={() => setReceiptFor(null)} onChanged={() => void load()} />}
    </div>
  )
}
