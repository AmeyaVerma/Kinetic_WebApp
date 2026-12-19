import { Fragment, useEffect, useMemo, useState } from 'react'
import { Card } from '../../../components/ui/Card'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { DateInput } from '../../../components/ui/DateInput'
import { supabase } from '../../../lib/supabaseClient'
import { fmtDate } from '../../../lib/dates'
import { AGE_LABELS, buildStatement, type StInvoice, type StReceipt, type StTable } from '../../../lib/statement'
import { downloadBlob, writeWorkbook } from '../../../lib/xlsxBook'
import { loadPortalTenant } from '../../../components/portalShell/portalApi'
import { call, inr, rows, type CustInvoice } from './klPortal'
import { klRpc } from '../klRelease'
import { Field, INPUT, Msg, Note, TD, TH, Title } from './PortalBits'
import { lifecycleSteps } from './klLifecycleCustomer'

/**
 * Kinetic customer portal additions (Siddharth 19 Dec 2026, portals section 4 and payment feature 1 revised, SQL 1650):
 * the booking lifecycle, Pay now (bank details plus a payment advice), receipts, the statement as PDF and Excel, and
 * detention running per box. Nothing here shows buy, rebate or profit: the functions return only what the customer owes.
 */

// ── Data ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface LcRow { step_key: string; done_at: string | null; boxes_done: number | null; boxes_total: number | null; planned_on: string | null }
export interface Receipt { receipt_id: string; receipt_no?: string | null; invoice_id: string; invoice_number: string | null; booking_id: string; booking_ref: string; received_on: string | null; amount: number; tds_amount: number; currency: string; mode: string | null; reference: string | null }
export interface Detention { booking_id: string; booking_ref: string; container_no: string; size_group: string | null; clock_start: string | null; clock_end: string | null; free_days: number; chargeable_days: number; amount_so_far: number; rate_today: number | null; currency: string | null }
export interface PortalCompany {
  legal_name?: string | null; address?: string | null; tel?: string | null; email?: string | null; website?: string | null
  gstin?: string | null; pan?: string | null; cin?: string | null; registered_office?: string | null
  bank_name?: string | null; account_no?: string | null; ifsc?: string | null
  usd?: { bank_name: string | null; account_no: string | null; swift: string | null } | null
}

/**
 * Receipts for the list: the payment build's numbered receipts (portal_receipts, feature 1) when that is on live, else the
 * confirmed payments on the invoices (kl_customer_receipts, SQL 1650). The statement always uses the latter, so its
 * balance matches the staff statement.
 */
export async function loadReceiptList(fallback: Receipt[]): Promise<Receipt[]> {
  const r = await klRpc('portal_receipts', {})
  const list = (r.data as Record<string, unknown>[] | null) ?? []
  if (r.missing || r.error || list.length === 0) return fallback
  const str = (v: unknown) => (v == null || v === '' ? null : String(v))
  return list.map((x) => ({
    receipt_id: String(x.id ?? x.receipt_id), receipt_no: str(x.receipt_no), invoice_id: String(x.invoice_id ?? ''), invoice_number: str(x.invoice_no ?? x.invoice_number),
    booking_id: String(x.booking_id ?? ''), booking_ref: String(x.booking_ref ?? ''), received_on: str(x.received_on ?? x.receipt_date ?? x.date),
    amount: Number(x.amount ?? 0), tds_amount: Number(x.tds_amount ?? 0), currency: String(x.currency ?? 'INR'), mode: str(x.mode), reference: str(x.reference ?? x.utr),
  }))
}

export async function loadCompany(): Promise<PortalCompany> {
  const r = await klRpc('kl_portal_company', {})
  return (r.data as PortalCompany) ?? {}
}

/** Detention per box: the box's current amount, keyed by booking and box number. */
export function useDetention(booking: string | null) {
  const [list, setList] = useState<Detention[]>([])
  useEffect(() => { void rows<Detention>('kl_customer_detention', { p_booking: booking }).then((r) => setList(r.rows)) }, [booking])
  return list
}
export const detentionKey = (bookingId: string, box: string) => `${bookingId}|${box}`

/** "USD 450 so far" or "Nothing yet". */
export function detentionText(d: Detention | undefined): string {
  if (!d) return ''
  if (!d.chargeable_days || !Number(d.amount_so_far)) return d.clock_end ? 'None' : 'Nothing yet'
  const so = `${inr(d.currency ?? 'USD', d.amount_so_far)} for ${d.chargeable_days} day${d.chargeable_days === 1 ? '' : 's'}`
  return d.clock_end ? so : `${so} so far${d.rate_today ? `, ${inr(d.currency ?? 'USD', d.rate_today)} a day now` : ''}`
}

// ── Lifecycle ───────────────────────────────────────────────────────────────────────────────────────────────────────
export function LifecycleCard({ bookingId, direction }: { bookingId: string; direction: string }) {
  const [data, setData] = useState<LcRow[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { void rows<LcRow>('kl_customer_lifecycle', { p_booking: bookingId }).then((r) => { setData(r.rows); setErr(r.error ?? '') }) }, [bookingId])
  const steps = useMemo(() => lifecycleSteps(direction, data ?? []), [direction, data])
  const doneCount = steps.filter((s) => s.row?.done_at).length
  const next = steps.find((s) => !s.row?.done_at)
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Title note={next ? `Next: ${next.label}` : 'Every step is done'}>Where your booking is</Title>
        <span className="text-fs-caption text-text-muted">{doneCount} of {steps.length} steps done</span>
      </div>
      <Msg text={err} />
      {data === null ? <p className="text-fs-body text-text-muted">Loading…</p> : (
        <ol className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2" aria-label="Lifecycle">
          {steps.map((s) => {
            const done = !!s.row?.done_at
            const part = !done && s.row?.boxes_done && s.row.boxes_total ? `${s.row.boxes_done} of ${s.row.boxes_total} boxes` : ''
            return (
              <li key={s.key} className="flex items-start gap-2 text-fs-body">
                <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${done ? 'bg-accent' : part ? 'bg-chip-transit-fg' : 'bg-border'}`} />
                <span className="min-w-0">
                  <span className={done ? 'text-text' : 'text-text-muted'}>{s.label}</span>
                  <span className="block text-fs-caption text-text-muted">
                    {done ? fmtDate(s.row!.done_at) : part || (s.row?.planned_on ? `Planned ${fmtDate(s.row.planned_on)}` : '')}
                  </span>
                </span>
              </li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}

// ── Pay now ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const PROOF_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
const PROOF_MAX = 10 * 1024 * 1024

export function BankDetails({ company, currency }: { company: PortalCompany; currency: string }) {
  const usd = currency !== 'INR' && company.usd?.account_no ? company.usd : null
  const lines: [string, string | null | undefined][] = usd
    ? [['Account name', company.legal_name], ['Bank', usd.bank_name], ['Account number', usd.account_no], ['SWIFT', usd.swift]]
    : [['Account name', company.legal_name], ['Bank', company.bank_name], ['Account number', company.account_no], ['IFSC', company.ifsc]]
  if (!lines.some(([, v]) => v) || !(usd?.account_no || company.account_no)) return <Note>Kinetic&apos;s bank details are printed on the invoice.</Note>
  return (
    <dl className="grid grid-cols-[130px_1fr] gap-y-1.5 rounded-card border border-border bg-surface-head p-3 text-fs-body">
      {lines.map(([k, v]) => (<Fragment key={k}><dt className="text-text-muted">{k}</dt><dd className="font-mono text-text">{v || '—'}</dd></Fragment>))}
    </dl>
  )
}

/** Pay now (feature 1, revised 19 Dec): pay by bank transfer, then send the payment advice. Accounts confirms it. */
export function PayNowModal({ invoice, canSend, onClose, onSent }: { invoice: CustInvoice | null; canSend: boolean; onClose: () => void; onSent: (msg: string) => void }) {
  const [company, setCompany] = useState<PortalCompany>({})
  const [ref, setRef] = useState('')
  const [on, setOn] = useState('')
  const [amount, setAmount] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [e, setE] = useState('')
  useEffect(() => { void loadCompany().then(setCompany) }, [])
  useEffect(() => { setRef(''); setOn(''); setFile(null); setE(''); setAmount(invoice?.total != null ? String(invoice.total) : '') }, [invoice])
  if (!invoice) return null
  const send = async () => {
    setE('')
    const amt = Number(amount)
    if (!ref.trim() || !on || !(amt > 0)) { setE('Type the bank reference (UTR), the date and the amount you paid.'); return }
    let path: string | null = null
    if (file) {
      if (!PROOF_TYPES.includes(file.type)) { setE('The payment advice must be a PDF or a photo (JPG, PNG or WebP).'); return }
      if (file.size > PROOF_MAX) { setE('The file is over 10 MB.'); return }
      const tenant = await loadPortalTenant()
      if (!tenant) { setE('Sign in again, then try once more.'); return }
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'advice'
      path = `${tenant}/payment-proofs/${invoice.invoice_id}/${Date.now()}_${safe}`
      const up = await supabase.storage.from('portal-payment-proofs').upload(path, file, { contentType: file.type })
      if (up.error) { setE(`Could not upload the file: ${up.error.message}`); return }
    }
    const err = await call('kl_portal_report_payment', { p_invoice: invoice.invoice_id, p_paid_on: on, p_amount: amt, p_reference: ref.trim(), p_proof_path: path })
    if (err) { setE(err); return }
    onSent(`Payment details sent for ${invoice.number ?? 'the invoice'}. Kinetic Accounts confirms it against the bank and marks it paid.`)
  }
  return (
    <Modal open onClose={onClose} title={`Pay ${invoice.number ?? 'invoice'}`} subtitle={`${inr(invoice.currency, invoice.total)} · due ${fmtDate(invoice.due_date)}`}
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button>{canSend && <Button onClick={send}>Send payment details</Button>}</>}>
      <div className="space-y-4">
        <div className="space-y-2">
          <p className="text-fs-body text-text-2">1. Pay by bank transfer (NEFT, RTGS or IMPS) to this account, with the invoice number in the remarks.</p>
          <BankDetails company={company} currency={invoice.currency} />
        </div>
        {canSend ? (
          <div className="space-y-3">
            <p className="text-fs-body text-text-2">2. Send us the payment details. You can pay less if you deducted TDS; Accounts records the rest as TDS.</p>
            <Field label="Bank reference (UTR)" required><input className={INPUT} value={ref} onChange={(x) => setRef(x.target.value)} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Paid on" required><DateInput value={on} onChange={setOn} aria-label="Paid on" /></Field>
              <Field label={`Amount paid (${invoice.currency})`} required><input className={INPUT} inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value.replace(/[^0-9.]/g, ''))} /></Field>
            </div>
            <Field label="Payment advice" hint="PDF or photo, up to 10 MB">
              <input type="file" accept={PROOF_TYPES.join(',')} className="text-fs-body text-text" onChange={(x) => setFile(x.target.files?.[0] ?? null)} />
            </Field>
            <Msg text={e} />
          </div>
        ) : <Note>Your login can see invoices. Ask your company&apos;s portal Admin or Accounts login to send the payment details.</Note>}
      </div>
    </Modal>
  )
}

// ── Receipts ────────────────────────────────────────────────────────────────────────────────────────────────────────
export function ReceiptsCard({ receipts, title = 'Receipts' }: { receipts: Receipt[]; title?: string }) {
  return (
    <Card className="overflow-hidden">
      <div className="p-4 pb-2"><Title note="Payments Kinetic Accounts has confirmed">{title}</Title></div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px]">
          <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Received</th><th className={TH}>Receipt</th><th className={TH}>Invoice</th><th className={TH}>Booking</th><th className={TH}>Reference</th><th className={`${TH} text-right`}>Amount</th><th className={`${TH} text-right`}>TDS</th></tr></thead>
          <tbody>
            {receipts.map((r) => (
              <tr key={r.receipt_id} className="border-b border-border last:border-0">
                <td className={`${TD} font-mono`}>{fmtDate(r.received_on)}</td>
                <td className={`${TD} font-mono`}>{r.receipt_no ?? ''}</td>
                <td className={`${TD} font-mono`}>{r.invoice_number}</td>
                <td className={`${TD} font-mono`}>{r.booking_ref}</td>
                <td className={TD}>{[r.mode, r.reference].filter(Boolean).join(' · ')}</td>
                <td className={`${TD} text-right font-mono`}>{inr(r.currency, r.amount)}</td>
                <td className={`${TD} text-right font-mono`}>{Number(r.tds_amount) ? inr(r.currency, r.tds_amount) : ''}</td>
              </tr>
            ))}
            {receipts.length === 0 && <tr><td colSpan={7} className="px-5 py-8 text-center text-fs-body text-text-muted">No payment confirmed yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

// ── Statement of account (PDF and Excel) ────────────────────────────────────────────────────────────────────────────
/** The portal's invoices and receipts in the shape the staff statement uses, so both give the same balance. */
export function statementTables(invoices: CustInvoice[], receipts: Receipt[], from: string, to: string): StTable[] {
  const inv: StInvoice[] = invoices.filter((i) => i.status !== 'Replaced').map((i) => ({
    id: i.invoice_id, doc_kind: i.kind ?? '', invoice_no: i.number, erp_ref: i.number, invoice_date: i.invoice_date, created_at: i.invoice_date ?? '',
    currency: i.currency, grand_total: i.total, paid_at: null, status: i.status === 'Cancelled' ? 'Cancelled' : i.status,
  }))
  const rc: StReceipt[] = receipts.map((r) => ({ invoice_id: r.invoice_id, received_on: r.received_on ?? '', amount: Number(r.amount), tds_amount: Number(r.tds_amount), reference: r.reference }))
  return buildStatement(inv, from, to, rc)
}

const money2 = (n: number) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function StatementDownload({ invoices, receipts, partyName }: { invoices: CustInvoice[]; receipts: Receipt[]; partyName: string }) {
  const today = new Date().toISOString().slice(0, 10)
  const fyStart = `${Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState(fyStart)
  const [to, setTo] = useState(today)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const name = `Kinetic statement ${partyName} ${from} to ${to}`.replace(/[^a-zA-Z0-9 ._-]/g, '')

  const excel = async () => {
    const t = statementTables(invoices, receipts, from, to)
    const sheets = (t.length ? t : [{ currency: 'INR', opening: 0, closing: 0, ageing: [0, 0, 0, 0], rows: [] }]).map((x) => ({
      name: `Statement ${x.currency}`,
      columns: ['Date', 'Document', 'Billed', 'Received or credited', 'Balance'],
      rows: [
        { cells: ['', 'Opening balance', '', '', x.opening.toFixed(2)], level: 0 },
        ...x.rows.map((r) => ({ cells: [r.date, r.doc, r.billed ? r.billed.toFixed(2) : '', r.received ? r.received.toFixed(2) : '', r.balance.toFixed(2)], level: 0 })),
        { cells: ['', 'Closing balance', '', '', x.closing.toFixed(2)], level: 0 },
        { cells: ['', '', '', '', ''], level: 0 },
        ...AGE_LABELS.map((l, i) => ({ cells: ['', `Owed ${l}`, '', '', x.ageing[i].toFixed(2)], level: 0 })),
      ],
    }))
    downloadBlob(await writeWorkbook(sheets), `${name}.xlsx`)
  }
  const pdf = async () => {
    setBusy(true); setMsg('')
    const tab = window.open('', '_blank') // opened in the tap; phone browsers block a tab opened after the PDF is built
    try {
      const [{ pdf: render }, { createElement }, { CustomerStatementDocument }, { loadInvoiceFonts }, co] = await Promise.all([
        import('@react-pdf/renderer'), import('react'), import('../../../lib/pdf/templates/CustomerStatementDocument'), import('../../../lib/pdf/templates/InvoiceDocument'), loadCompany(),
      ])
      const t = statementTables(invoices, receipts, from, to)
      const block = {
        legalName: co.legal_name ?? 'Kinetic International Logistics Pvt. Ltd.', addressLine: (co.address ?? '').replace(/\s*\n\s*/g, ' '), tel: co.tel ?? '', email: co.email ?? '',
        website: co.website ?? '', gstin: co.gstin ?? '', pan: co.pan ?? '', cin: co.cin ?? '', registeredOffice: co.registered_office ?? co.address ?? '',
        bankName: co.bank_name ?? '', bankAccount: co.account_no ?? '', bankIfsc: co.ifsc ?? '', tagline: 'Your Cargo. Our Commitment.',
      }
      const p = { company: block, customer: partyName, from: fmtDate(from), to: fmtDate(to), generatedOn: fmtDate(new Date()),
        tables: t.map((x) => ({ currency: x.currency, opening: money2(x.opening), closing: money2(x.closing), ageing: AGE_LABELS.map((l, i) => [l, money2(x.ageing[i])]),
          rows: x.rows.map((r) => [fmtDate(r.date), r.doc, r.billed ? money2(r.billed) : '', r.received ? money2(r.received) : '', money2(r.balance)]) })) }
      const fonts = await loadInvoiceFonts()
      const blob = await render(createElement(CustomerStatementDocument, { f: fonts, logo: null, p }) as never).toBlob()
      const href = URL.createObjectURL(blob)
      if (tab) tab.location.href = href; else window.open(href, '_blank')
    } catch (x) { tab?.close(); setMsg(x instanceof Error ? x.message : 'Could not make the statement.') }
    setBusy(false)
  }
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>Download statement</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Statement of account" subtitle="Invoices, credit notes and payments with the running balance"
        footer={<><Button variant="secondary" disabled={busy} onClick={() => void excel()}>Excel</Button><Button disabled={busy} onClick={() => void pdf()}>PDF</Button></>}>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="From"><DateInput value={from} onChange={setFrom} aria-label="From" /></Field>
            <Field label="To"><DateInput value={to} onChange={setTo} aria-label="To" /></Field>
          </div>
          <Note>It covers the invoices on this portal. A payment shows once Kinetic Accounts has confirmed it.</Note>
          <Msg text={msg} />
        </div>
      </Modal>
    </>
  )
}
