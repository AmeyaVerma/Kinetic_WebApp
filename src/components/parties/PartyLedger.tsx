import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, BookOpen, Plus } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, istDay } from '../../lib/dates'
import { uploadProblem } from '../../lib/uploadRules'
import { openInTab } from '../../lib/openFile'
import { signedUrl } from '../../lib/ffDocs'
import { useAuthStore } from '../../store/useAuthStore'
import { amt, balanceMeaning, buildLedger, compareLedgers, customerStanding, drCr, erpEntries, zohoListedTotal, zohoOwnBalance, zohoStanding, type CompareStatus, type ErpLedgerDoc } from '../../lib/partyLedger'
import { gstTreatmentLabel } from '../../lib/gstTreatment'
import { downloadBlob, writeWorkbook } from '../../lib/xlsxBook'
import { logExport } from '../../lib/exportLog'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { askText } from '../ui/askText'
import { toastError, toastOk } from '../ui/Toast'
import { Loading } from '../ui/Loading'
import { PartyStanding } from './PartyStanding'
import { usePartyProformas } from '../customers/usePartyOwes'

interface PartyInfo {
  id: string; name: string; legal_name: string; gstin: string | null; customer_type: string | null; gst_treatment: string | null
  opening_balance: number | null; opening_balance_date: string | null; linked_agents: number; zoho_contact_id: string | null; zoho_gst_treatment: string | null
  /** 1540: may this person record / apply an advance received (receipts tick) or paid (payables pay tick) */
  can_receive?: boolean; can_pay?: boolean
}
interface ZohoRead {
  docs: ErpLedgerDoc[]; read_at: string; warnings?: string[]
  contact: { gst_treatment: string | null; outstanding_receivable: number | null; outstanding_payable: number | null; unused_credits_receivable?: number | null; unused_credits_payable?: number | null }
}
type Source = 'compare' | 'zoho' | 'erp'
const STATUS_LABEL: Record<CompareStatus, string> = { same: 'Matches', amount: 'Amount differs', 'erp-only': 'Only in ERP', 'zoho-only': 'Only in Zoho' }
const STATUS_ROW: Record<CompareStatus, string> = { same: '', amount: 'bg-accent-orange/10', 'erp-only': 'bg-accent-coral/10', 'zoho-only': 'bg-accent-coral/10' }
const MODES = ['Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other']
const signedAmt = (n: number | null) => (n == null ? '' : drCr(n))
const errText = (e: { message?: string } | null) => (e?.message ?? '').replace(/^.*?ERROR:\s*/, '') || 'That did not go through.'

/** Indian financial year start for a date: 1 April */
const fyStart = (d: string) => (Number(d.slice(5, 7)) >= 4 ? `${d.slice(0, 4)}-04-01` : `${Number(d.slice(0, 4)) - 1}-04-01`)

/**
 * 17 Dec (Siddharth): a party's ledger, customer and vendor together, in INR. Two sources:
 *   ERP: sales invoices, notes and receipts of this party, and the purchase bills and payments of the agent linked to it (SQL 1268).
 *   Zoho books: the same documents as Zoho Books holds them for the linked contact, read live (nothing is written to Zoho).
 * 19 Dec (change 4, SQL 1540): vendor bills reach the party whoever the vendor is, advances are their own lines (record, apply,
 * void here), and "Compare" sets ERP and Zoho side by side with every difference highlighted. Compare is the default where the
 * party is linked to Zoho. Balances only, never a margin or profit.
 * Admin, or staff with the Customer statement tick; the database refuses anyone else.
 */
export function PartyLedger({ partyId }: { partyId: string }) {
  const today = istDay(new Date())
  const pf = usePartyProformas(partyId)
  const [from, setFrom] = useBackState('party-ledger.from', fyStart(today))
  const [to, setTo] = useBackState('party-ledger.to', today)
  const [info, setInfo] = useState<{ party: PartyInfo; docs: ErpLedgerDoc[] } | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const [source, setSource] = useState<Source>('erp')
  const [onlyDiff, setOnlyDiff] = useBackState('party-ledger.onlyDiff', false)
  const [reload, setReload] = useState(0)
  const [advForm, setAdvForm] = useState<null | { direction: 'Received' | 'Paid'; on: string; currency: string; fx: string; amount: string; mode: string; reference: string; note: string }>(null)
  const [applyFor, setApplyFor] = useState<null | { adv: ErpLedgerDoc; target: string; amount: string }>(null)
  const [zoho, setZoho] = useState<ZohoRead | null>(null)
  const [zohoErr, setZohoErr] = useState('')
  const [busy, setBusy] = useState(false)
  /** kr/013: the payment advice of the advance being recorded, and the advices on file by advance */
  const [advice, setAdvice] = useState<File | null>(null)
  const [advices, setAdvices] = useState<Record<string, string>>({})

  const readZoho = useCallback(async () => {
    setBusy(true); setZohoErr('')
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'ledger', party_id: partyId } })
    setBusy(false)
    const msg = (data as { error?: string } | null)?.error
    if (error || msg) {
      let m = msg ?? ''
      try { const ctx = (error as { context?: Response } | null)?.context; if (!m && ctx) m = ((await ctx.json()) as { error?: string }).error ?? '' } catch { /* keep the plain message */ }
      setZohoErr(m || 'Zoho could not be read just now. The ERP ledger is shown instead.')
      setSource('erp'); return
    }
    setZoho(data as ZohoRead)
  }, [partyId])

  useEffect(() => {
    let live = true
    void (async () => {
      const { data, error } = await supabase.rpc('party_ledger', { p_party: partyId })
      if (!live) return
      if (error) { setErr(/function .*party_ledger|does not exist|schema cache/i.test(error.message) ? 'The ledger appears once SQL 1268 is run.' : error.message); setInfo(null); return }
      const v = data as { party: PartyInfo; docs: ErpLedgerDoc[] }
      setInfo(v)
      if (v.docs.some((d) => d.kind === 'Advance received' || d.kind === 'Advance paid')) {
        const { data: files } = await supabase.from('party_advances').select('id, proof_path').eq('party_id', partyId).not('proof_path', 'is', null)
        if (live) setAdvices(Object.fromEntries(((files ?? []) as { id: string; proof_path: string }[]).map((x) => [x.id, x.proof_path])))
      }
      if (reload === 0 && v.party.zoho_contact_id) { setSource('compare'); void readZoho() }
    })()
    return () => { live = false }
  }, [partyId, readZoho, reload])

  const docs = source === 'zoho' ? zoho?.docs ?? null : source === 'erp' ? info?.docs ?? null : null
  const opening = info ? { amount: Number(info.party.opening_balance ?? 0), date: info.party.opening_balance_date } : null
  const cmp = useMemo(() => (source === 'compare' && info && zoho ? compareLedgers(info.docs, zoho.docs, opening, from, to) : null),
    // opening is rebuilt from info on each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source, info, zoho, from, to])
  const ledger = useMemo(() => {
    if (!info || !docs) return null
    const p = info.party
    return buildLedger(erpEntries(docs), { amount: Number(p.opening_balance ?? 0), date: p.opening_balance_date }, from, to)
  }, [info, docs, from, to])

  if (info === undefined) return <Loading />
  if (info === null) return <p className="text-sm text-muted">{err}</p>
  const p = info.party
  const readAt = zoho ? new Date(zoho.read_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'now'
  const srcLabel = source === 'compare' ? `ERP beside Zoho Books, Zoho read ${readAt}` : source === 'zoho' ? `Zoho Books, read ${zoho ? new Date(zoho.read_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'now'}` : 'ERP documents'
  const zohoT = zoho?.contact.gst_treatment ?? p.zoho_gst_treatment
  const typeLabel = (k: string) => (k === 'Vendor bill' ? 'Purchase bill' : k)
  const own = zoho ? zohoOwnBalance(zoho.contact) : null
  const listed = zoho ? zohoListedTotal(zoho.docs) : null
  const gap = own != null && listed != null ? Math.round((own - listed) * 100) / 100 : null

  // kr/012: where the customer stands today; Zoho's own figures when the ledger on screen is read from Zoho
  const vendorSide = info.docs.some((d) => d.kind === 'Vendor bill' || d.kind === 'Advance paid'), salesSide = info.docs.some((d) => d.kind === 'Sales invoice' || d.kind === 'Advance received')
  const books = source === 'erp' ? null : zohoStanding(zoho?.contact)
  const standing = source !== 'erp' && !zoho ? null : books ?? customerStanding(info.docs, opening)
  const showStanding = standing && (salesSide || !vendorSide || standing.owes > 0 || standing.free > 0)

  // ── advances (1540) ──
  const canAdv = !!(p.can_receive || p.can_pay)
  const openAdvForm = () => { setAdvice(null); setAdvForm({ direction: p.can_receive ? 'Received' : 'Paid', on: today, currency: 'INR', fx: '1', amount: '', mode: 'Bank transfer', reference: '', note: '' }) }
  const saveAdvance = async () => {
    if (!advForm) return
    // asked once, here: every invoice this advance is used on carries the same advice
    if (advForm.direction === 'Received' && !advice) { toastError('Attach the payment advice (pick a file, or paste a screenshot with Ctrl+V).'); return }
    const bad = advice ? uploadProblem(advice) : null
    if (bad) { toastError(bad); return }
    setBusy(true)
    let path: string | null = null
    if (advice) {
      path = `${useAuthStore.getState().activeCompanyId}/receipts/advances/${Date.now()}-${advice.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)}`
      const up = await supabase.storage.from('ff-doc-files').upload(path, advice, { upsert: false })
      if (up.error) { setBusy(false); toastError(up.error.message); return }
    }
    const { error } = await supabase.rpc('party_advance_add', { p_party: partyId, p_direction: advForm.direction, p_on: advForm.on, p_currency: advForm.currency, p_amount: Number(advForm.amount),
      p_fx: Number(advForm.fx), p_mode: advForm.mode, p_reference: advForm.reference, p_note: advForm.note,
      p_proof_path: path, p_proof_name: advice?.name ?? null })
    setBusy(false)
    if (error) { toastError(errText(error)); return }
    toastOk(`Advance ${advForm.direction === 'Received' ? 'received' : 'paid'} recorded.`)
    setAdvForm(null); setAdvice(null); setReload((n) => n + 1)
  }
  const targetsFor = (adv: ErpLedgerDoc) => info.docs.filter((d) => Number(d.open_amount) > 0.005 && d.id &&
    (adv.kind === 'Advance received' ? d.kind === 'Sales invoice' || d.kind === 'Debit note' : d.kind === 'Vendor bill'))
  const startApply = (adv: ErpLedgerDoc) => {
    const t = targetsFor(adv)[0]
    setApplyFor({ adv, target: t?.id ?? '', amount: t ? String(suggest(adv, t)) : '' })
  }
  // invoice amounts are in the invoice's own currency; bill amounts in INR
  const suggest = (adv: ErpLedgerDoc, t: ErpLedgerDoc) => {
    const left = Number(adv.unapplied_inr ?? 0)
    if (adv.kind === 'Advance paid') return Math.min(Number(t.open_amount), left)
    const ratio = Number(t.amount) ? Number(t.amount_inr) / Number(t.amount) : 1
    return Math.round(Math.min(Number(t.open_amount), left / (ratio || 1)) * 100) / 100
  }
  const doApply = async () => {
    if (!applyFor?.adv.id || !applyFor.target) return
    setBusy(true)
    const { error } = await supabase.rpc('party_advance_apply', { p_advance: applyFor.adv.id, p_target: applyFor.target, p_amount: Number(applyFor.amount) })
    setBusy(false)
    if (error) { toastError(errText(error)); return }
    toastOk('Advance applied.')
    setApplyFor(null); setReload((n) => n + 1)
  }
  const voidAdv = async (adv: ErpLedgerDoc) => {
    if (!adv.id) return
    const reason = await askText('Void this advance', { label: 'Reason', okLabel: 'Void advance' })
    if (!reason) return
    setBusy(true)
    const { error } = await supabase.rpc('party_advance_void', { p_advance: adv.id, p_reason: reason })
    setBusy(false)
    if (error) { toastError(errText(error)); return }
    toastOk('Advance voided.')
    setReload((n) => n + 1)
  }
  const mayUse = (d?: ErpLedgerDoc) => !!d && (d.kind === 'Advance received' ? !!p.can_receive : d.kind === 'Advance paid' ? !!p.can_pay : false)

  const rowsOut = (ledger?.rows ?? []).map((r) => [fmtDate(r.date), typeLabel(r.kind), r.ref, r.note ?? '', amt(r.debit), amt(r.credit), drCr(r.balance)])
  const excel = async () => {
    if (source === 'compare' && cmp) {
      const sg = (n: number | null) => (n == null ? '' : n.toFixed(2))
      const blob = await writeWorkbook([{ name: 'ERP beside Zoho', columns: ['Date', 'Type', 'ERP reference', 'Zoho reference', 'ERP (INR, Dr +)', 'Zoho (INR, Dr +)', 'Difference (Zoho less ERP)', 'Result', 'How paired / note'], rows: [
        ...cmp.rows.filter((r) => !onlyDiff || r.status !== 'same').map((r) => ({ level: 0, cells: [r.date, typeLabel(r.kind), r.erp == null ? '' : r.ref, r.zohoRef ?? '', sg(r.erp), sg(r.zoho), r.diff.toFixed(2), STATUS_LABEL[r.status], r.how ?? ''] })),
        { level: 0, cells: ['', '', 'Closing balance', '', cmp.erp.closing.toFixed(2), cmp.zoho.closing.toFixed(2), cmp.difference.toFixed(2), '', ''] },
      ] }])
      logExport('xlsx', `Ledger compare ${p.name} ${from} to ${to}`)
      downloadBlob(blob, `Ledger ERP beside Zoho ${p.name} ${from} to ${to}.xlsx`)
      return
    }
    if (!ledger) return
    const blob = await writeWorkbook([{ name: 'Ledger', columns: ['Date', 'Type', 'Reference', 'Details', 'Debit (INR)', 'Credit (INR)', 'Balance (INR)', 'Dr/Cr'], rows: [
      { level: 0, cells: ['', '', 'Opening balance', '', '', '', Math.abs(ledger.opening).toFixed(2), ledger.opening > 0 ? 'Dr' : ledger.opening < 0 ? 'Cr' : ''] },
      ...ledger.rows.map((r) => ({ level: 0, cells: [r.date, typeLabel(r.kind), r.ref, r.note ?? '', r.debit ? r.debit.toFixed(2) : '', r.credit ? r.credit.toFixed(2) : '', Math.abs(r.balance).toFixed(2), r.balance > 0 ? 'Dr' : r.balance < 0 ? 'Cr' : ''] })),
      { level: 0, cells: ['', '', 'Closing balance', '', ledger.totalDebit.toFixed(2), ledger.totalCredit.toFixed(2), Math.abs(ledger.closing).toFixed(2), ledger.closing > 0 ? 'Dr' : ledger.closing < 0 ? 'Cr' : ''] },
    ] }])
    logExport('xlsx', `Ledger ${p.name} ${from} to ${to}`)
    downloadBlob(blob, `Ledger ${p.name} ${from} to ${to}.xlsx`)
  }
  const pdf = async () => {
    if (!ledger) return
    setBusy(true)
    const tab = window.open('', '_blank') // opened in the tap; phone browsers block a tab opened after the PDF is built
    try {
      const [{ pdf: render }, { createElement }, { PartyLedgerDocument }, { loadInvoiceFonts }, { loadCompany }] = await Promise.all([
        import('@react-pdf/renderer'), import('react'), import('../../lib/pdf/templates/PartyLedgerDocument'), import('../../lib/pdf/templates/InvoiceDocument'), import('../../lib/ffDocs'),
      ])
      const [fonts, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
      const payload = { company: co.block, party: p.legal_name || p.name, gstin: p.gstin ?? '', treatment: gstTreatmentLabel(p.gst_treatment), source: srcLabel, from: fmtDate(from), to: fmtDate(to), generatedOn: fmtDate(new Date()),
        opening: drCr(ledger.opening), closing: drCr(ledger.closing), closingMeaning: balanceMeaning(ledger.closing, p.name), totalDebit: amt(ledger.totalDebit), totalCredit: amt(ledger.totalCredit), rows: rowsOut }
      const blob = await render(createElement(PartyLedgerDocument, { f: fonts, logo: co.logoUrl, p: payload }) as never).toBlob()
      logExport('pdf', `Ledger ${p.name} ${from} to ${to}`)
      const href = URL.createObjectURL(blob)
      if (tab) tab.location.href = href; else window.open(href, '_blank')
    } catch (e) { tab?.close(); setErr(e instanceof Error ? e.message : 'Could not build the PDF.') }
    setBusy(false)
  }

  const chip = (k: Source, label: string, off?: boolean) => (
    <button type="button" disabled={off} onClick={() => { setSource(k); if (k !== 'erp' && !zoho) void readZoho() }}
      className={`rounded-btn border px-3 py-1.5 text-xs disabled:opacity-50 ${source === k ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-line text-heading hover:bg-surface-2'}`}>{label}</button>
  )
  return (
    <div className="space-y-3" data-testid="party-ledger">
      {showStanding && <PartyStanding pf={pf} s={standing} from={books ? 'Zoho Books' : 'the ERP'} vendor={vendorSide} />}
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <p className="mb-0.5 text-[11px] font-semibold text-muted">Source</p>
          <div className="flex gap-1.5">{chip('compare', 'Compare', !p.zoho_contact_id)}{chip('zoho', 'Zoho books', !p.zoho_contact_id)}{chip('erp', 'ERP')}</div>
        </div>
        <label className="text-[11px] font-semibold text-muted">From<TextInput type="date" className="mt-0.5" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-[11px] font-semibold text-muted">To<TextInput type="date" className="mt-0.5" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Button size="sm" variant="secondary" disabled={(source === 'compare' ? !cmp : !ledger) || busy} className="disabled:opacity-50" onClick={() => void excel()}>Excel</Button>
        {source !== 'compare' && <Button size="sm" variant="secondary" disabled={!ledger || busy} className="disabled:opacity-50" onClick={() => void pdf()}>PDF</Button>}
        {source === 'erp' && canAdv && !advForm && <Button size="sm" variant="secondary" disabled={busy} onClick={openAdvForm}><Plus size={13} /> Record advance</Button>}
        {source !== 'erp' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void readZoho()}>Read Zoho again</Button>}
      </div>
      {!p.zoho_contact_id && <p className="text-xs text-muted">Not linked to a Zoho contact, so this ledger is built from ERP documents. Link the contact in the Parties master to read the books in Zoho.</p>}
      {zohoErr && <p className="flex items-center gap-1.5 text-xs text-accent-orange"><AlertTriangle size={12} /> {zohoErr}</p>}
      {zoho?.warnings?.map((w) => <p key={w} className="flex items-center gap-1.5 text-xs text-accent-orange"><AlertTriangle size={12} /> {w}</p>)}
      {zohoT && p.gst_treatment && zohoT !== p.gst_treatment && <p className="flex items-center gap-1.5 text-xs text-accent-orange"><AlertTriangle size={12} /> GST treatment differs: ERP {gstTreatmentLabel(p.gst_treatment)}, Zoho {gstTreatmentLabel(zohoT)}.</p>}

      {advForm && source === 'erp' && (
        <div className="space-y-2 rounded-btn border border-line bg-surface-2/50 p-3" data-testid="advance-form"
          onPaste={(e) => { const f = [...e.clipboardData.files][0]; if (f) { e.preventDefault(); setAdvice(f) } }}>
          <p className="text-xs font-semibold text-heading">Record an advance: money {advForm.direction === 'Received' ? 'received from' : 'paid to'} {p.name} before there is an {advForm.direction === 'Received' ? 'invoice' : 'bill'}</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] font-semibold text-muted">Advance<Select className="mt-0.5" value={advForm.direction} onChange={(e) => setAdvForm({ ...advForm, direction: e.target.value as 'Received' | 'Paid' })}>
              {p.can_receive && <option value="Received">Received from party</option>}{p.can_pay && <option value="Paid">Paid to party</option>}</Select></label>
            <label className="text-[11px] font-semibold text-muted">Date<TextInput type="date" className="mt-0.5" max={today} value={advForm.on} onChange={(e) => setAdvForm({ ...advForm, on: e.target.value })} /></label>
            <label className="text-[11px] font-semibold text-muted">Currency<TextInput className="mt-0.5 w-20" value={advForm.currency} onChange={(e) => setAdvForm({ ...advForm, currency: e.target.value.toUpperCase(), fx: e.target.value.toUpperCase() === 'INR' ? '1' : advForm.fx })} /></label>
            {advForm.currency !== 'INR' && <label className="text-[11px] font-semibold text-muted">Rate to INR<TextInput type="number" step="0.0001" className="mt-0.5 w-24" value={advForm.fx} onChange={(e) => setAdvForm({ ...advForm, fx: e.target.value })} /></label>}
            <label className="text-[11px] font-semibold text-muted">Amount<TextInput type="number" step="0.01" className="mt-0.5 w-32" value={advForm.amount} onChange={(e) => setAdvForm({ ...advForm, amount: e.target.value })} /></label>
            <label className="text-[11px] font-semibold text-muted">How<Select className="mt-0.5" value={advForm.mode} onChange={(e) => setAdvForm({ ...advForm, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</Select></label>
            <label className="text-[11px] font-semibold text-muted">UTR / cheque no.<TextInput className="mt-0.5" value={advForm.reference} onChange={(e) => setAdvForm({ ...advForm, reference: e.target.value })} /></label>
            <label className="text-[11px] font-semibold text-muted">Note<TextInput className="mt-0.5" value={advForm.note} onChange={(e) => setAdvForm({ ...advForm, note: e.target.value })} /></label>
          </div>
          <div className="rounded-btn border border-dashed border-line p-3 text-xs">
            <input type="file" aria-label="Payment advice" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setAdvice(e.target.files?.[0] ?? null)} className="block w-full text-xs" />
            <span className="mt-1 block text-muted">{advice ? <span className="text-primary">Payment advice attached: {advice.name}</span>
              : advForm.direction === 'Received' ? 'Payment advice: pick a file, or paste a screenshot with Ctrl+V. It is asked only here, not again when the advance is used on an invoice.'
              : 'Payment advice, if you have it: pick a file, or paste a screenshot with Ctrl+V.'}</span>
          </div>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !(Number(advForm.amount) > 0)} className="disabled:opacity-50" onClick={() => void saveAdvance()}>Save advance</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdvForm(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {applyFor && source === 'erp' && (() => {
        const ts = targetsFor(applyFor.adv)
        const t = ts.find((x) => x.id === applyFor.target)
        return (
          <div className="space-y-2 rounded-btn border border-line bg-surface-2/50 p-3" data-testid="advance-apply">
            <p className="text-xs font-semibold text-heading">Apply the advance of {fmtDate(applyFor.adv.date)} (₹{amt(Number(applyFor.adv.unapplied_inr ?? 0)) || '0.00'} left) to an open {applyFor.adv.kind === 'Advance received' ? 'invoice' : 'purchase bill'}</p>
            {ts.length === 0 ? <p className="text-xs text-muted">This party has no open {applyFor.adv.kind === 'Advance received' ? 'invoice or debit note' : 'approved purchase bill'} to apply it to.</p> : (
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-[11px] font-semibold text-muted">{applyFor.adv.kind === 'Advance received' ? 'Invoice' : 'Bill'}<Select className="mt-0.5" value={applyFor.target} onChange={(e) => { const nt = ts.find((x) => x.id === e.target.value); setApplyFor({ ...applyFor, target: e.target.value, amount: nt ? String(suggest(applyFor.adv, nt)) : '' }) }}>
                  {ts.map((x) => <option key={x.id ?? x.ref} value={x.id ?? ''}>{x.ref} · {fmtDate(x.date)} · due {x.kind === 'Vendor bill' ? 'INR' : x.currency ?? 'INR'} {amt(Number(x.open_amount))}</option>)}</Select></label>
                <label className="text-[11px] font-semibold text-muted">Amount ({t && t.kind !== 'Vendor bill' ? t.currency ?? 'INR' : 'INR'})<TextInput type="number" step="0.01" className="mt-0.5 w-32" value={applyFor.amount} onChange={(e) => setApplyFor({ ...applyFor, amount: e.target.value })} /></label>
              </div>
            )}
            <div className="flex gap-2">
              {ts.length > 0 && <Button size="sm" disabled={busy || !(Number(applyFor.amount) > 0)} className="disabled:opacity-50" onClick={() => void doApply()}>Apply</Button>}
              <Button size="sm" variant="ghost" onClick={() => setApplyFor(null)}>Cancel</Button>
            </div>
          </div>
        )
      })()}

      {source === 'compare' ? (!zoho ? (zohoErr ? null : <Loading what="Reading Zoho" />) : cmp && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[['ERP closing', drCr(cmp.erp.closing)], ['Zoho closing', drCr(cmp.zoho.closing)], ['Difference', drCr(cmp.difference)], ['Lines that differ', String(cmp.counts.amount + cmp.counts['erp-only'] + cmp.counts['zoho-only'])]].map(([k, v], i) => (
              <div key={k} className={`rounded-btn border px-3 py-2 ${i === 2 && Math.abs(cmp.difference) > 1 ? 'border-accent-orange bg-accent-orange/10' : 'border-line bg-surface-2/50'}`}><p className="text-[10px] uppercase tracking-wide text-muted">{k}</p><p className="font-mono text-sm font-semibold text-heading">{i < 3 ? '₹ ' : ''}{v}</p></div>
            ))}
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-body">
            <span className="flex items-center gap-1.5"><BookOpen size={13} /> {Math.abs(cmp.difference) <= 1 ? 'ERP and Zoho agree for this period.' : `Zoho's closing is ₹${amt(Math.abs(cmp.difference))} ${cmp.difference > 0 ? 'more Dr' : 'more Cr'} than the ERP's.`}</span>
            <span className="text-muted">{cmp.counts.same} match · {cmp.counts.amount} amount differs · {cmp.counts['erp-only']} only in ERP · {cmp.counts['zoho-only']} only in Zoho. Source: {srcLabel}.</span>
          </p>
          {gap != null && Math.abs(gap) > 1 && (
            <p className="text-[11px] text-muted">Zoho's own balance for this contact today is ₹{drCr(own ?? 0)}; the Zoho documents listed add up to ₹{drCr(listed ?? 0)}. The ₹{drCr(gap)} gap is held in Zoho but not itemised by its API (an opening balance or entries Zoho does not list for a contact).</p>
          )}
          <label className="flex w-fit items-center gap-1.5 text-xs text-heading"><input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> Only differences</label>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-xs" data-testid="ledger-compare">
              <thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="py-1.5">Date</th><th>Type</th><th>Reference</th><th className="text-right">ERP</th><th className="text-right">Zoho</th><th className="text-right">Difference</th><th>Result</th></tr></thead>
              <tbody>
                {cmp.rows.filter((r) => !onlyDiff || r.status !== 'same').map((r, i) => (
                  <tr key={i} className={`border-b border-line ${STATUS_ROW[r.status]}`}>
                    <td className="py-1.5 whitespace-nowrap">{fmtDate(r.date)}</td>
                    <td>{typeLabel(r.kind)}</td>
                    <td className="font-mono">{r.erp == null ? '' : r.ref}{r.zohoRef && r.zohoRef !== r.ref ? <span className="block text-[10px] text-muted">Zoho {r.zohoRef}</span> : null}</td>
                    <td className="text-right font-mono">{signedAmt(r.erp)}</td>
                    <td className="text-right font-mono">{signedAmt(r.zoho)}</td>
                    <td className={`text-right font-mono ${r.status === 'same' ? 'text-muted' : 'font-semibold'}`}>{r.status === 'same' ? '' : drCr(r.diff)}</td>
                    <td><span className={r.status === 'same' ? 'text-muted' : r.status === 'amount' ? 'font-semibold text-accent-orange' : 'font-semibold text-accent-coral'}>{STATUS_LABEL[r.status]}</span>{r.how ? <span className="block text-[10px] text-muted">{r.how}</span> : null}</td>
                  </tr>
                ))}
                {cmp.rows.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-muted">Nothing in this period.</td></tr>}
                <tr className="font-semibold"><td className="py-1.5" colSpan={3}>Closing balance</td><td className="text-right font-mono">{drCr(cmp.erp.closing)}</td><td className="text-right font-mono">{drCr(cmp.zoho.closing)}</td><td className="text-right font-mono">{drCr(cmp.difference)}</td><td /></tr>
              </tbody>
            </table>
          </div>
          {p.linked_agents === 0 && <p className="text-[11px] text-muted">Purchase bills reach this ledger when their vendor, line, CFS or transporter matches this party by agent link, GSTIN or name.</p>}
        </>
      )) : source === 'zoho' && !zoho ? <Loading what="Reading Zoho" /> : ledger && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[['Opening', drCr(ledger.opening)], ['Debits', amt(ledger.totalDebit) || '0.00'], ['Credits', amt(ledger.totalCredit) || '0.00'], ['Closing', drCr(ledger.closing)]].map(([k, v]) => (
              <div key={k} className="rounded-btn border border-line bg-surface-2/50 px-3 py-2"><p className="text-[10px] uppercase tracking-wide text-muted">{k}</p><p className="font-mono text-sm font-semibold text-heading">₹ {v}</p></div>
            ))}
          </div>
          <p className="flex items-center gap-1.5 text-xs text-body"><BookOpen size={13} /> {balanceMeaning(ledger.closing, p.name)} <span className="text-muted">Source: {srcLabel}.</span></p>
          {source === 'zoho' && zoho && (zoho.contact.outstanding_receivable != null || zoho.contact.outstanding_payable != null) && (
            <p className="text-[11px] text-muted">Zoho's own figures for this contact today: receivable ₹{amt(zoho.contact.outstanding_receivable ?? 0) || '0.00'}, payable ₹{amt(zoho.contact.outstanding_payable ?? 0) || '0.00'}.</p>
          )}
          {ledger.insideOpening > 0 && <p className="text-[11px] text-muted">{ledger.insideOpening} document(s) dated on or before {fmtDate(p.opening_balance_date)} are inside the opening balance and are not listed again.</p>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="py-1.5">Date</th><th>Type</th><th>Reference</th><th>Details</th><th className="text-right">Debit</th><th className="text-right">Credit</th><th className="text-right">Balance</th></tr></thead>
              <tbody>
                <tr className="border-b border-line text-muted"><td className="py-1.5" colSpan={6}>Opening balance as on {fmtDate(from)}</td><td className="text-right font-mono">{drCr(ledger.opening)}</td></tr>
                {ledger.rows.map((r, i) => (
                  <tr key={i} className="border-b border-line">
                    <td className="py-1.5 whitespace-nowrap">{fmtDate(r.date)}</td>
                    <td>{typeLabel(r.kind)}</td>
                    <td className="font-mono">{r.ref}</td>
                    <td className="text-muted">{r.note && /^Booking /.test(r.note) && source === 'erp' ? <><Link className="text-link hover:underline" to={`/freight/${r.note.slice(8).split(' · ')[0]}`}>{r.note.split(' · ')[0]}</Link>{r.note.includes(' · ') ? ` · ${r.note.split(' · ').slice(1).join(' · ')}` : ''}</> : r.note}
                      {source === 'erp' && r.doc?.id && advices[r.doc.id] && <button type="button" className="ml-2 whitespace-nowrap text-link hover:underline"
                        onClick={async () => { const at = advices[r.doc?.id ?? '']; if (!(await openInTab(() => signedUrl(at)))) toastError('The advice could not be opened.') }}>Payment advice</button>}
                      {source === 'erp' && mayUse(r.doc) && r.doc?.id && (
                        <span className="ml-2 inline-flex gap-2 whitespace-nowrap">
                          {Number(r.doc.unapplied_inr) > 0.005 && <button type="button" disabled={busy} className="text-link hover:underline disabled:opacity-50" onClick={() => r.doc && startApply(r.doc)}>Apply</button>}
                          {Math.abs(Number(r.doc.unapplied_inr) - Number(r.doc.amount_inr)) < 0.01 && <button type="button" disabled={busy} className="text-accent-coral hover:underline disabled:opacity-50" onClick={() => r.doc && void voidAdv(r.doc)}>Void</button>}
                        </span>
                      )}
                    </td>
                    <td className="text-right font-mono">{amt(r.debit)}</td>
                    <td className="text-right font-mono">{amt(r.credit)}</td>
                    <td className="text-right font-mono">{drCr(r.balance)}</td>
                  </tr>
                ))}
                {ledger.rows.length === 0 && <tr><td colSpan={7} className="py-4 text-center text-muted">Nothing in this period.</td></tr>}
                <tr className="font-semibold"><td className="py-1.5" colSpan={4}>Closing balance</td><td className="text-right font-mono">{amt(ledger.totalDebit)}</td><td className="text-right font-mono">{amt(ledger.totalCredit)}</td><td className="text-right font-mono">{drCr(ledger.closing)}</td></tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
