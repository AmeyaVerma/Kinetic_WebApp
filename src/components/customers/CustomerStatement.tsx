import { useBackState } from '../../lib/backState'
import { useState } from 'react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { AGE_LABELS, buildStatement, type StInvoice, type StReceipt, type StTable } from '../../lib/statement'
import { downloadCsv } from '../../lib/csv'
import { logExport } from '../../lib/exportLog'
import { fmtDate } from '../../lib/dates'
import { money } from '../../lib/invoiceCalc'
import { useCompanyKind } from '../../lib/company'

/** E1.6: the customer statement for a period, as PDF (laid out like the SOA) and Excel (CSV). Finance and Admin only: it holds money, and invoices are read through the Accounts tab rules. */
export function CustomerStatement({ partyId, partyName }: { partyId: string; partyName: string }) {
  // Kinetic (21 Dec, Siddharth): the statement follows the party's Ledger, so drafts, cancelled, void and test documents stay off it, as they do on the Ledger tab.
  const sameAsLedger = useCompanyKind() === 'kinetic'
  const today = new Date().toISOString().slice(0, 10)
  const [from, setFrom] = useBackState('customer-statement.from', `${today.slice(0, 4)}-04-01`)
  const [to, setTo] = useBackState('customer-statement.to', today)
  const [tables, setTables] = useState<StTable[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const run = async () => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.from('invoices').select('id, doc_kind, invoice_no, erp_ref, invoice_date, created_at, currency, grand_total, paid_at, status, is_test').eq('party_id', partyId).is('deleted_at', null).in('doc_kind', ['Tax Invoice', 'Credit Note', 'Debit Note'])
    setBusy(false)
    if (error) return setMsg(error.message)
    const invs = ((data as (StInvoice & { is_test?: boolean | null })[]) ?? [])
      .filter((i) => !sameAsLedger || (!i.is_test && !['Draft', 'Cancelled', 'Void'].includes(String(i.status ?? ''))))
    const { data: rc } = invs.length ? await supabase.from('invoice_receipts').select('invoice_id, received_on, amount, tds_amount, round_off, reference, is_test').in('invoice_id', invs.map((i) => i.id)).is('voided_at', null) : { data: [] }
    setTables(buildStatement(invs, from, to, ((rc as (StReceipt & { is_test?: boolean | null; round_off?: number | null })[]) ?? []).filter((r) => !sameAsLedger || !r.is_test).map((r) => ({ ...r, tds_amount: Number(r.tds_amount ?? 0) + Number(r.round_off ?? 0) }))))
  }
  const csv = async () => {
    if (!tables) return
    await downloadCsv(`statement-${partyName}-${from}-to-${to}`, tables.flatMap((t) => [
      { Currency: t.currency, Date: '', Document: 'Opening balance', Billed: '', Received: '', Balance: t.opening },
      ...t.rows.map((r) => ({ Currency: t.currency, Date: r.date, Document: r.doc, Billed: r.billed, Received: r.received, Balance: r.balance })),
      { Currency: t.currency, Date: '', Document: 'Closing balance', Billed: '', Received: '', Balance: t.closing },
    ]))
  }
  const pdf = async () => {
    if (!tables) return
    setBusy(true); setMsg('')
    const tab = window.open('', '_blank') // opened in the tap; phone browsers block a tab opened after the PDF is built
    try {
      const [{ pdf: render }, { createElement }, { CustomerStatementDocument }, { loadInvoiceFonts }, { loadCompany }] = await Promise.all([
        import('@react-pdf/renderer'), import('react'), import('../../lib/pdf/templates/CustomerStatementDocument'), import('../../lib/pdf/templates/InvoiceDocument'), import('../../lib/ffDocs'),
      ])
      const [fonts, co] = await Promise.all([loadInvoiceFonts(), loadCompany()])
      const p = { company: co.block, customer: partyName, from: fmtDate(from), to: fmtDate(to), generatedOn: fmtDate(new Date()), tables: tables.map((t) => ({ currency: t.currency, opening: money(t.opening), closing: money(t.closing), ageing: AGE_LABELS.map((l, i) => [l, money(t.ageing[i])]), rows: t.rows.map((r) => [fmtDate(r.date), r.doc, r.billed ? money(r.billed) : '', r.received ? money(r.received) : '', money(r.balance)]) })) }
      const blob = await render(createElement(CustomerStatementDocument, { f: fonts, logo: co.logoUrl, p }) as never).toBlob()
      logExport('pdf', `Customer statement ${partyName} ${from} to ${to}`)
      const href = URL.createObjectURL(blob)
      if (tab) tab.location.href = href; else window.open(href, '_blank')
    } catch (e) { tab?.close(); setMsg(e instanceof Error ? e.message : 'Could not build the statement.') }
    setBusy(false)
  }
  return (
    <div className="space-y-3" data-testid="customer-statement">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[11px] font-semibold text-muted">From<TextInput type="date" className="mt-0.5" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-[11px] font-semibold text-muted">To<TextInput type="date" className="mt-0.5" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Button size="sm" disabled={busy} onClick={() => void run()}>Show statement</Button>
        <Button size="sm" variant="secondary" disabled={!tables || busy} className="disabled:opacity-50" onClick={() => void pdf()}>PDF</Button>
        <Button size="sm" variant="secondary" disabled={!tables} className="disabled:opacity-50" onClick={() => void csv()}>Excel (CSV)</Button>
      </div>
      {msg && <p className="text-xs text-red-600">{msg}</p>}
      {tables?.length === 0 && <p className="text-sm text-muted">Nothing was billed or received in this period.</p>}
      {tables?.map((t) => (
        <table key={t.currency} className="w-full text-xs">
          <caption className="pb-1 text-left font-semibold text-heading">{t.currency}</caption>
          <tbody>
            <tr className="border-b border-line text-muted"><td colSpan={4}>Opening balance</td><td className="text-right font-mono">{money(t.opening)}</td></tr>
            {t.rows.map((r, i) => <tr key={i} className="border-b border-line"><td className="py-1">{fmtDate(r.date)}</td><td>{r.doc}</td><td className="text-right font-mono">{r.billed ? money(r.billed) : ''}</td><td className="text-right font-mono">{r.received ? money(r.received) : ''}</td><td className="text-right font-mono">{money(r.balance)}</td></tr>)}
            <tr className="font-semibold"><td colSpan={4} className="py-1">Closing balance</td><td className="text-right font-mono">{money(t.closing)}</td></tr>
          </tbody>
          <tfoot><tr className="text-muted"><td colSpan={5} className="pt-2 text-[11px]">Ageing: {AGE_LABELS.map((l, i) => `${l} ${money(t.ageing[i])}`).join(' · ')}</td></tr></tfoot>
        </table>
      ))}
    </div>
  )
}
