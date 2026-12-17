import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, BookOpen } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { amt, balanceMeaning, buildLedger, drCr, erpEntries, type ErpLedgerDoc } from '../../lib/partyLedger'
import { gstTreatmentLabel } from '../../lib/gstTreatment'
import { downloadBlob, writeWorkbook } from '../../lib/xlsxBook'
import { logExport } from '../../lib/exportLog'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { Loading } from '../ui/Loading'

interface PartyInfo {
  id: string; name: string; legal_name: string; gstin: string | null; customer_type: string | null; gst_treatment: string | null
  opening_balance: number | null; opening_balance_date: string | null; linked_agents: number; zoho_contact_id: string | null; zoho_gst_treatment: string | null
}
interface ZohoRead { docs: ErpLedgerDoc[]; read_at: string; contact: { gst_treatment: string | null; outstanding_receivable: number | null; outstanding_payable: number | null } }

/** Indian financial year start for a date: 1 April */
const fyStart = (d: string) => (Number(d.slice(5, 7)) >= 4 ? `${d.slice(0, 4)}-04-01` : `${Number(d.slice(0, 4)) - 1}-04-01`)

/**
 * 17 Dec (Siddharth): a party's ledger, customer and vendor together, in INR. Two sources:
 *   ERP: sales invoices, notes and receipts of this party, and the purchase bills and payments of the agent linked to it (SQL 1268).
 *   Zoho books: the same documents as Zoho Books holds them for the linked contact, read live (nothing is written to Zoho).
 * Zoho is the default where the party is linked, because the books are kept there. Balances only, never a margin or profit.
 * Admin, or staff with the Customer statement tick; the database refuses anyone else.
 */
export function PartyLedger({ partyId }: { partyId: string }) {
  const today = new Date().toISOString().slice(0, 10)
  const [from, setFrom] = useState(fyStart(today))
  const [to, setTo] = useState(today)
  const [info, setInfo] = useState<{ party: PartyInfo; docs: ErpLedgerDoc[] } | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const [source, setSource] = useState<'erp' | 'zoho'>('erp')
  const [zoho, setZoho] = useState<ZohoRead | null>(null)
  const [zohoErr, setZohoErr] = useState('')
  const [busy, setBusy] = useState(false)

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
      if (v.party.zoho_contact_id) { setSource('zoho'); void readZoho() }
    })()
    return () => { live = false }
  }, [partyId, readZoho])

  const docs = source === 'zoho' ? zoho?.docs ?? null : info?.docs ?? null
  const ledger = useMemo(() => {
    if (!info || !docs) return null
    const p = info.party
    return buildLedger(erpEntries(docs), { amount: Number(p.opening_balance ?? 0), date: p.opening_balance_date }, from, to)
  }, [info, docs, from, to])

  if (info === undefined) return <Loading />
  if (info === null) return <p className="text-sm text-muted">{err}</p>
  const p = info.party
  const srcLabel = source === 'zoho' ? `Zoho Books, read ${zoho ? new Date(zoho.read_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'now'}` : 'ERP documents'
  const zohoT = zoho?.contact.gst_treatment ?? p.zoho_gst_treatment
  const typeLabel = (k: string) => (k === 'Vendor bill' ? 'Purchase bill' : k)

  const rowsOut = (ledger?.rows ?? []).map((r) => [fmtDate(r.date), typeLabel(r.kind), r.ref, r.note ?? '', amt(r.debit), amt(r.credit), drCr(r.balance)])
  const excel = async () => {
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

  const chip = (k: 'erp' | 'zoho', label: string, off?: boolean) => (
    <button type="button" disabled={off} onClick={() => { setSource(k); if (k === 'zoho' && !zoho) void readZoho() }}
      className={`rounded-btn border px-3 py-1.5 text-xs disabled:opacity-50 ${source === k ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-line text-heading hover:bg-surface-2'}`}>{label}</button>
  )
  return (
    <div className="space-y-3" data-testid="party-ledger">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <p className="mb-0.5 text-[11px] font-semibold text-muted">Source</p>
          <div className="flex gap-1.5">{chip('zoho', 'Zoho books', !p.zoho_contact_id)}{chip('erp', 'ERP')}</div>
        </div>
        <label className="text-[11px] font-semibold text-muted">From<TextInput type="date" className="mt-0.5" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-[11px] font-semibold text-muted">To<TextInput type="date" className="mt-0.5" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Button size="sm" variant="secondary" disabled={!ledger || busy} className="disabled:opacity-50" onClick={() => void excel()}>Excel</Button>
        <Button size="sm" variant="secondary" disabled={!ledger || busy} className="disabled:opacity-50" onClick={() => void pdf()}>PDF</Button>
        {source === 'zoho' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void readZoho()}>Read Zoho again</Button>}
      </div>
      {!p.zoho_contact_id && <p className="text-xs text-muted">Not linked to a Zoho contact, so this ledger is built from ERP documents. Link the contact in the Parties master to read the books in Zoho.</p>}
      {zohoErr && <p className="flex items-center gap-1.5 text-xs text-accent-orange"><AlertTriangle size={12} /> {zohoErr}</p>}
      {source === 'erp' && p.linked_agents === 0 && <p className="text-xs text-muted">No agent or vendor in the Agents master is linked to this party, so purchase bills are not in the ERP ledger.</p>}
      {zohoT && p.gst_treatment && zohoT !== p.gst_treatment && <p className="flex items-center gap-1.5 text-xs text-accent-orange"><AlertTriangle size={12} /> GST treatment differs: ERP {gstTreatmentLabel(p.gst_treatment)}, Zoho {gstTreatmentLabel(zohoT)}.</p>}

      {source === 'zoho' && !zoho ? <Loading what="Reading Zoho" /> : ledger && (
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
                    <td className="text-muted">{r.note && /^Booking /.test(r.note) && source === 'erp' ? <><Link className="text-link hover:underline" to={`/freight/${r.note.slice(8).split(' · ')[0]}`}>{r.note.split(' · ')[0]}</Link>{r.note.includes(' · ') ? ` · ${r.note.split(' · ').slice(1).join(' · ')}` : ''}</> : r.note}</td>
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
