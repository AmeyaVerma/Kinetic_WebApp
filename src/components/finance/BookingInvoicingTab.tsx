import { Fragment, useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { approvalStates, askedOf, type ApprovalState } from '../../lib/invoiceApprovalStates'
import { keepPortalPdfs } from '../../lib/portalInvoicePdf'
import { openInTab } from '../../lib/openFile'
import { invokeZohoPush } from './zohoPush'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { useAccess } from '../../lib/access'
import { InvoicingPanel, type PrefillCharge } from '../invoicing/InvoicingPanel'
import { InvoicePdfButton } from '../invoicing/InvoicePdfButton'
import { fmtDate } from '../../lib/dates'
import { AdminTag, amountIn, thCls, useIsAdmin } from './shared'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { ReceiptsDialog, type ReceiptInvoice } from '../invoicing/ReceiptsDialog'
import { MakeReceiptButton } from '../invoicing/MakeReceiptButton'
import { balanceOf, settledOf, type ReceiptLike } from '../../lib/receipts'
import { creditsAgainst } from '../../lib/creditNotes'
import { NOT_OWED_YET, proformaState } from '../../lib/proformaState'
import { docsMissingFor, type DocsMissingRow } from '../../lib/docsMissing'
import { bumpLifecycle } from '../../lib/lifecycleProgress'
import { useLcVersion } from '../kinetic/klLcVersion'
import type { InvSteps } from '../rks-booking/InvoiceSteps'
import { todayIst } from '../rks-booking/ui'
import { useTdsLetter } from '../invoicing/TdsLetterStrip'

/**
 * Screen 13, Booking invoicing. Drop-in for <InvoicingPanel> in the booking's Invoicing tab (same props).
 * Two cards: the freight invoice (USD, no GST) and the local invoice (INR, GST 18%), each with charge, quantity, rate and amount, totals,
 * Push draft to Zoho and Preview PDF. Cost totals (from vendor bills) are Admin only.
 * Staff see charge, quantity and status only, with "Ask Admin to raise". Accounts see amounts when ticked.
 * The full editor (add, edit, notes, receipts) stays underneath as "All documents".
 * 1610 (RKS): a "Payment" strip lists every saved draft (Proforma) and issued Tax Invoice with received, balance and Paid / Part paid /
 * Pending / Overdue, and Mark paid (UTR + payment advice) for Finance and Admin (acc.receipts.use). A draft becomes a Tax Invoice only once
 * it is paid in full (Ameya 19 Dec; the database refuses it otherwise).
 */
interface Inv { made_in_erp?: boolean | null; id: string; erp_ref: string | null; invoice_no: string | null; doc_kind: string; status: string; currency: string; grand_total: number | null; total_inr: number | null; invoice_date: string; due_date: string | null; locked_at: string | null; zoho_invoice_id: string | null; zoho_status: string | null; type: string; tax_treatment: string | null; party_name: string | null }
interface Rec extends ReceiptLike { invoice_id: string; received_on: string; created_at: string }
/** Customer portal (SQL 3800): is it on the portal, and what the customer told us they paid. */
interface OnPortal { id: string; published_to_portal: boolean; reported_at: string | null; reported_paid_on: string | null; reported_amount: number | null; reported_reference: string | null; reported_proof_path: string | null }

/** Paid / Part paid / Overdue / Pending for one issued Tax Invoice (same rule as rks_invoice_report in SQL 1610). */
function payWord(i: { status: string; zoho_status: string | null; due_date: string | null }, total: number, recs: ReceiptLike[], credits = 0): { word: string; bal: number; got: number } {
  const got = settledOf(recs)
  const paidFlag = i.status === 'Paid' || i.zoho_status === 'Paid'
  const bal = paidFlag ? 0 : balanceOf(total, recs, credits)
  if (bal <= 0.005) return { word: 'Paid', bal: 0, got }
  if (got > 0.005) return { word: 'Part paid', bal, got }
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
  return { word: i.due_date && i.due_date < today ? 'Overdue' : 'Pending', bal, got }
}
const payTone = (w: string) => (w === 'Paid' ? 'bg-emerald-100 text-emerald-800' : w === 'Overdue' ? 'bg-red-100 text-red-800' : w === 'Part paid' ? 'bg-amber-100 text-amber-800' : 'bg-surface-head text-text-2')
interface Line { id: string; invoice_id: string; line_no: number | null; particulars: string; qty: number; uom: string | null; rate: number; amount: number; gst_rate: number | null }

type Props = { /** Kinetic NVOCC (3811): only the Payment table; the tab around it keeps its own invoice panels */ paymentOnly?: boolean; /** goes up when the invoice panels around it changed something */ again?: number; /** a payment changed here */ onChanged?: () => void; onHold?: boolean; booking?: { id: string; ref: string }; ff?: { id: string; ref: string }; partyId?: string | null; prefill?: { lines: PrefillCharge[]; nonce: number }; lane?: { mode?: string | null; origin?: string | null; destination?: string | null } }

const KINDS = [
  { cur: 'USD', title: 'Freight invoice', sub: 'USD, no GST' },
  { cur: 'INR', title: 'Local invoice', sub: 'INR, GST 18%' },
] as const

export function BookingInvoicingTab(props: Props) {
  const admin = useIsAdmin()
  const access = useAccess()
  const seeAmounts = admin || access.can('acc.amounts.view') || access.can('acc.invoice.create.use')
  const col = props.booking ? 'booking_id' : 'ff_shipment_id'
  const id = props.booking?.id ?? props.ff?.id
  const [inv, setInv] = useState<Inv[] | null>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [cost, setCost] = useState<Record<string, number>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(true)
  const coKind = useCompanyKind()
  const rks = coKind !== 'fedrex' // Kinetic too (SQL 3520)
  const kineticCo = coKind === 'kinetic'
  const sends = useFeature('portal_rules') // "Send to customer" and what the customer says they paid: RKS, and Kinetic from SQL 3830. Before it Kinetic keeps the table it had
  const [recs, setRecs] = useState<Rec[]>([])
  const [credits, setCredits] = useState<Map<string, number>>(new Map())
  const [portal, setPortal] = useState<Map<string, OnPortal>>(new Map())
  const [appr, setAppr] = useState<Map<string, ApprovalState>>(new Map())
  const [papers, setPapers] = useState<Map<string, DocsMissingRow>>(new Map()) // what the Tax Invoice of a paid proforma still waits for
  const [noPdf, setNoPdf] = useState<string[]>([])
  const [notFound, setNotFound] = useState<{ id: string; why: string } | null>(null)
  const [payFor, setPayFor] = useState<ReceiptInvoice | null>(null)
  // 3220 (Siddharth, 24 Dec): the TDS declaration is optional, so a settled invoice is Paid; the note stays until it is in
  const { state: tdsState, reload: reloadTds } = useTdsLetter(rks ? (props.ff?.id ?? null) : null, props.paymentOnly ? (props.booking?.id ?? null) : null)

  const load = useCallback(async () => {
    if (!id) { setInv([]); return }
    const { data } = await supabase.from('invoices').select('id, erp_ref, invoice_no, doc_kind, status, made_in_erp, currency, grand_total, total_inr, invoice_date, due_date, locked_at, zoho_invoice_id, zoho_status, type, tax_treatment, party_name').eq(col, id).eq('type', 'AR').is('deleted_at', null).in('doc_kind', sends ? ['Proforma', 'Tax Invoice', 'Debit Note'] : ['Proforma', 'Tax Invoice']).neq('status', 'Cancelled').order('created_at', { ascending: false })
    const list = ((data as Inv[]) ?? []).filter((x) => !props.paymentOnly || x.made_in_erp) // older Zoho records keep their own list
    setInv(list)
    if (list.length) {
      const { data: l } = await supabase.from('invoice_lines').select('id, invoice_id, line_no, particulars, qty, uom, rate, amount, gst_rate').in('invoice_id', list.map((x) => x.id)).order('line_no')
      setLines((l as Line[]) ?? [])
      const tax = list.filter((x) => x.doc_kind === 'Proforma' || x.status !== 'Draft').map((x) => x.id)
      if (tax.length) {
        const { data: r } = await supabase.from('invoice_receipts').select('invoice_id, received_on, amount, tds_amount, round_off, voided_at, created_at').in('invoice_id', tax)
        setRecs((r as Rec[]) ?? [])
        if (rks) {
          setCredits(await creditsAgainst(tax))
          setPapers(await docsMissingFor(list.filter((x) => x.doc_kind === 'Proforma' && !x.locked_at).map((x) => x.id)))
        }
        if (sends) {
          const { data: p } = await supabase.from('invoices').select('id, published_to_portal, reported_at, reported_paid_on, reported_amount, reported_reference, reported_proof_path').in('id', tax)
          setAppr(await approvalStates(tax))
          setPortal(new Map(((p as OnPortal[]) ?? []).map((x) => [x.id, x])))
        }
      } else setRecs([])
    } else { setLines([]); setRecs([]) }
    if (admin && col === 'ff_shipment_id') {
      const { data: v } = await supabase.from('vendor_bills').select('currency, amount').eq('ff_shipment_id', id)
      const c: Record<string, number> = {}
      for (const r of (v as { currency: string; amount: number }[]) ?? []) c[r.currency] = (c[r.currency] ?? 0) + Number(r.amount)
      setCost(c)
    }
  }, [id, col, admin, rks, sends, props.paymentOnly])
  useEffect(() => { void load() }, [load, props.again])

  // the customer's PDF copy follows the invoice (SQL 3801): saved again when the one on the portal no longer matches
  const mayPublish = access.can('acc.invoice.publish.use') || (!!props.paymentOnly && access.can('acc.invoice.request_release.use'))
  const shown = [...portal.values()].filter((x) => x.published_to_portal).map((x) => x.id).sort().join(',')
  useEffect(() => {
    if (!mayPublish || !shown) return
    let on = true
    void keepPortalPdfs(shown.split(',')).then((x) => { if (on) setNoPdf(x) })
    return () => { on = false }
  }, [mayPublish, shown])
  const retryPdf = async (i: Inv) => { setBusy(i.id); const left = await keepPortalPdfs([i.id]); setNoPdf((v) => v.filter((x) => x !== i.id || left.includes(x))); setBusy('') }

  const push = async (i: Inv) => {
    setBusy(i.id); setMsg('')
    const { data, error } = await invokeZohoPush(i.id)
    let text = ''
    if (error) {
      text = error.message
      try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
      if (/not found|failed to send|404/i.test(text)) text = 'Zoho is not connected yet. Nothing was sent.'
    }
    await supabase.rpc('zoho_note_failure', { p_id: i.id, p_error: text })
    setBusy(''); setMsg(text || (data?.message ?? 'Draft pushed to Zoho.')); await load()
  }

  /** Sent to the customer here is sent on the Lifecycle: its own invoice step gets today's date when it is still open. Never stops the sending; the tick by hand stays. */
  const markSent = async (invoice: string): Promise<boolean> => {
    if (!id) return false
    const { data } = await (props.booking ? supabase.rpc('kl_invoice_steps_list', { p_booking: id }) : supabase.rpc('ff_invoice_steps_list', { p_ff: id }))
    const row = (data as InvSteps | null)?.rows.find((r) => r.side === 'sales' && r.invoice?.id === invoice && !r.on)
    if (!row) return false
    const { error } = await supabase.rpc('ff_invoice_step_mark', { p_id: row.id, p_on: todayIst() })
    if (!error) { if (props.booking) useLcVersion.getState().bump(id); else bumpLifecycle(id) }
    return !error
  }
  const publish = async (i: Inv) => {
    setBusy(i.id); setMsg('')
    const { error } = await supabase.rpc('publish_invoice', { p_invoice: i.id })
    // Kinetic NVOCC: a customer on credit hold, an Admin or Approver releases the invoice first
    if (props.paymentOnly && error?.message.includes('credit hold')) {
      const why = window.prompt('This customer is on credit hold. Why should the invoice go out? Your reason goes to an Admin or Approver.')?.trim()
      const r = why ? await supabase.rpc('request_invoice_release', { p_invoice: i.id, p_reason: why }) : null
      setBusy(''); setMsg(!r ? error.message : r.error ? r.error.message : 'Asked. It goes to the customer once an Admin or Approver agrees.')
      return
    }
    const ticked = error ? false : await markSent(i.id)
    setBusy(''); setMsg(error ? error.message : `${i.erp_ref ?? i.invoice_no ?? 'The invoice'} is sent. The customer sees it on the portal now.${ticked ? ' It is marked sent on the Lifecycle too.' : ''}`)
    await load()
  }
  const reject = async () => {
    if (!notFound) return
    setBusy(notFound.id); setMsg('')
    const { error } = await supabase.rpc('rks_payment_report_reject', { p_invoice: notFound.id, p_reason: notFound.why })
    setBusy(''); setMsg(error ? error.message : 'The customer is told. The invoice is back in their To pay list.')
    if (!error) setNotFound(null)
    await load()
  }
  const openProof = async (path: string) => {
    if (!(await openInTab(async () => (await supabase.storage.from('portal-payment-proofs').createSignedUrl(path, 300)).data?.signedUrl ?? null))) setMsg('The payment advice could not be opened.')
  }

  if (!inv) return props.paymentOnly ? null : <Loading />
  const state = (i: Inv) => (i.zoho_invoice_id ? 'In Zoho' : i.locked_at ? 'Created' : 'Draft')
  const taxInvs = rks && seeAmounts ? inv.filter((i) => i.doc_kind === 'Proforma' || i.status !== 'Draft') : []
  const mayPay = access.can('acc.receipts.use')
  const numberOf = (i: Inv) => i.erp_ref ?? i.invoice_no ?? (i.doc_kind === 'Proforma' ? 'Proforma' : 'Tax Invoice')
  const totalOf = (i: Inv) => Number(i.grand_total ?? i.total_inr ?? 0)

  return (
    <div className="space-y-4">
      {payFor && <ReceiptsDialog invoice={payFor} onClose={() => setPayFor(null)} onChanged={() => { void load(); void reloadTds(); props.onChanged?.() }} />}
      {taxInvs.length > 0 && (
        <section className="rounded-card border border-border bg-surface" data-testid="tax-invoice-payments">
          <header className="border-b border-border px-4 py-3">
            <h3 className="text-[14px] font-semibold text-text">Payment</h3>
            <p className="text-[12px] text-text-muted">{kineticCo ? 'Press Record payment to enter it' : 'Press Paid to record it'}, in full or after TDS deduction, with the UTR and the payment advice. A draft becomes a Tax Invoice only once it is paid. The TDS declaration is optional.</p>
          </header>
          <div className="overflow-x-auto">
          <table className="w-full text-[12px]">
            <thead><tr className="bg-surface-head"><th className={thCls}>Invoice</th><th className={thCls}>Type</th><th className={thCls}>Date</th><th className={`${thCls} text-right`}>Total</th><th className={`${thCls} text-right`}>Received</th><th className={`${thCls} text-right`}>Balance</th><th className={thCls}>Status</th><th className={thCls} /></tr></thead>
            <tbody>
              {taxInvs.map((i) => {
                const mine = recs.filter((r) => r.invoice_id === i.id)
                const p0 = payWord(i, totalOf(i), mine, credits.get(i.id))
                const cut = mine.some((r) => !r.voided_at && Number(r.tds_amount) > 0)
                // one that is not approved is not owed yet: the word of the invoice list above, not "Overdue" (kr/066)
                const held = proformaState(i, p0.bal, askedOf(appr, i.id))
                const p = held && NOT_OWED_YET.includes(held) ? { ...p0, word: held } : p0, noDecl = cut && !!tdsState?.pending
                const op = portal.get(i.id)
                // what the customer told us stays until a receipt is recorded after it
                const said = op?.reported_at && p.bal > 0.005 && !mine.some((r) => !r.voided_at && r.created_at > (op.reported_at as string)) ? op : null
                const ri: ReceiptInvoice = { id: i.id, ref: numberOf(i), currency: i.currency ?? 'INR', total: totalOf(i), party: i.party_name,
                  told: said ? { on: said.reported_paid_on, amount: said.reported_amount, reference: said.reported_reference, proof: said.reported_proof_path } : undefined }
                return (
                  <Fragment key={i.id}>
                  <tr className="h-11 border-t border-border">
                    <td className="px-3 font-mono text-text">{numberOf(i)}</td>
                    <td className="px-3 text-text-2">{i.doc_kind}</td>
                    <td className="px-3 text-text-2">{fmtDate(i.invoice_date)}</td>
                    <td className="px-3 text-right font-mono text-text">{amountIn(i.currency, totalOf(i))}</td>
                    <td className="px-3 text-right font-mono text-text-2">{amountIn(i.currency, p.got)}</td>
                    <td className="px-3 text-right font-mono text-text">{amountIn(i.currency, p.bal)}</td>
                    <td className="px-3"><span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${payTone(p.word)}`}>{p.word}</span>{noDecl && <span className="ml-2 text-[11px] text-warning" data-testid="tds-not-received">TDS declaration not received</span>}{i.doc_kind === 'Proforma' && p.word === 'Paid' && <span className="ml-2 text-[11px] text-text-muted">{papers.get(i.id)?.missing.length ? `Tax Invoice waits for: ${papers.get(i.id)!.missing.join(', ')}` : appr.get(i.id)?.hold ? 'Tax Invoice waits for the approval' : 'Tax Invoice can be created'}</span>}</td>
                    <td className="px-3 text-right">
                      <span className="inline-flex items-center justify-end gap-3">
                        {!sends ? null : op?.published_to_portal ? <span className="text-[11px] text-text-muted">Sent to customer{noPdf.includes(i.id) && <> · <button className="text-link hover:underline disabled:opacity-50" disabled={busy === i.id} title="The customer sees this invoice without its PDF" onClick={() => void retryPdf(i)}>{busy === i.id ? 'Saving PDF…' : 'PDF not saved, retry'}</button></>}</span>
                          // Siddharth, 26 Dec: a proforma goes to the customer only once it is approved and somebody presses this (the database refuses it too)
                          : i.doc_kind === 'Proforma' && (appr.get(i.id)?.hold !== false || appr.get(i.id)?.request?.status !== 'Approved') ? <span className="text-[11px] text-text-muted" data-testid="send-after-approval">Send after approval</span>
                          : mayPublish && op && <button className="text-[12px] font-medium text-link hover:underline disabled:opacity-50" disabled={busy === i.id} onClick={() => void publish(i)} data-testid="publish-portal">Send to customer</button>}
                        {p.bal > 0.005 && mayPay
                          ? <Button size="sm" onClick={() => setPayFor(ri)} data-testid="mark-paid">{rks ? 'Record payment' : 'Paid'}</Button>
                          : <button className="text-[12px] font-medium text-link hover:underline" onClick={() => setPayFor(ri)}>{noDecl && mayPay ? 'Add declaration' : mine.length ? 'Payments' : 'View'}</button>}
                        {/* 2060 (Ameya 20 Dec): Make Receipt, to the right of Paid, for a paid Tax Invoice */}
                        <MakeReceiptButton invoiceId={i.id} docKind={i.doc_kind} status={i.status} compact />
                      </span>
                    </td>
                  </tr>
                  {said && (
                    <tr data-testid="customer-says-paid"><td colSpan={8} className="px-3 pb-3">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded border border-border bg-surface-head px-3 py-2 text-[12px] text-text">
                        <span><b>Customer says paid</b> {amountIn(i.currency, Number(said.reported_amount ?? 0))}{said.reported_paid_on ? ` on ${fmtDate(said.reported_paid_on)}` : ''} · UTR <span className="font-mono">{said.reported_reference}</span></span>
                        {said.reported_proof_path && <button className="font-medium text-link hover:underline" onClick={() => void openProof(said.reported_proof_path as string)}>Payment advice</button>}
                        <span className="text-text-muted">Check the bank, then press Record payment.</span>
                        {mayPay && notFound?.id !== i.id && <button className="font-medium text-link hover:underline" onClick={() => setNotFound({ id: i.id, why: '' })}>Not in our bank</button>}
                        {notFound?.id === i.id && (
                          <span className="flex w-full flex-wrap items-center gap-2">
                            <input className="min-w-[14rem] flex-1 rounded-input border border-line bg-surface px-3 py-1.5" autoFocus maxLength={300} placeholder="What should the customer check?" aria-label="What should the customer check?" value={notFound.why} onChange={(e) => setNotFound({ id: i.id, why: e.target.value })} />
                            <Button size="sm" disabled={busy === i.id || notFound.why.trim().length < 3} onClick={() => void reject()}>Tell the customer</Button>
                            <Button size="sm" variant="ghost" onClick={() => setNotFound(null)}>Cancel</Button>
                          </span>
                        )}
                      </div>
                    </td></tr>
                  )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          </div>
          {msg && <p className="border-t border-border px-4 py-2 text-[12px] text-text-2" role="status">{msg}</p>}
        </section>
      )}
      {!props.paymentOnly && <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {KINDS.map((k) => {
          const mine = inv.filter((i) => i.currency === k.cur && i.doc_kind !== 'Debit Note')
          const first = mine[0]
          const ls = first ? lines.filter((l) => l.invoice_id === first.id) : []
          const total = mine.reduce((a, i) => a + Number(i.grand_total ?? 0), 0)
          return (
            <section key={k.cur} className="rounded-card border border-border bg-surface" data-testid={`inv-card-${k.cur}`}>
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
                <div>
                  <h3 className="text-[14px] font-semibold text-text">{k.title}</h3>
                  <p className="text-[12px] text-text-muted">{k.sub}{first ? ` · ${first.erp_ref ?? first.invoice_no ?? 'Draft'} · ${fmtDate(first.invoice_date)}` : ''}</p>
                </div>
                {first && <span className="rounded bg-surface-head px-2 py-0.5 text-[11px] font-semibold text-text-2">{state(first)}</span>}
              </header>
              {!first ? (
                <div className="px-4 py-6 text-[13px] text-text-muted">
                  Not raised yet.{!seeAmounts && ' Ask Admin to raise.'}
                  {seeAmounts && ' Use Add in All documents below to raise it from the rates.'}
                </div>
              ) : (
                <>
                  <table className="w-full text-[12px]">
                    <thead><tr className="bg-surface-head"><th className={thCls}>Charge</th><th className={`${thCls} text-right`}>Qty</th>{seeAmounts && <><th className={`${thCls} text-right`}>Rate</th><th className={`${thCls} text-right`}>Amount</th></>}</tr></thead>
                    <tbody>
                      {ls.map((l) => (
                        <tr key={l.id} className="h-11 border-t border-border">
                          <td className="px-3 text-text">{l.particulars}</td>
                          <td className="px-3 text-right font-mono text-text-2">{Number(l.qty)}{l.uom ? ` ${l.uom}` : ''}</td>
                          {seeAmounts && <><td className="px-3 text-right font-mono text-text-2">{amountIn(k.cur, l.rate)}</td><td className="px-3 text-right font-mono text-text">{amountIn(k.cur, l.amount)}</td></>}
                        </tr>
                      ))}
                      {ls.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-center text-text-muted">No lines yet.</td></tr>}
                    </tbody>
                    {seeAmounts && (
                      <tfoot>
                        <tr className="border-t border-border bg-surface-head"><td className="px-3 py-2 text-[12px] font-semibold text-text" colSpan={3}>Total{k.cur === 'INR' ? ' (with GST)' : ''}</td><td className="px-3 py-2 text-right font-mono text-[13px] font-semibold text-text">{amountIn(k.cur, total)}</td></tr>
                        {admin && cost[k.cur] !== undefined && (
                          <tr className="border-t border-border"><td className="px-3 py-2 text-[12px] text-text-muted" colSpan={3}>Cost (vendor bills) <AdminTag /></td><td className="px-3 py-2 text-right font-mono text-[12px] text-text-2">{amountIn(k.cur, cost[k.cur])}</td></tr>
                        )}
                      </tfoot>
                    )}
                  </table>
                  <div className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
                    {seeAmounts ? (
                      <>
                        <InvoicePdfButton invoiceId={first.id} label="Preview PDF" />
                        {!first.zoho_invoice_id && <Button size="sm" variant="secondary" disabled={busy === first.id} onClick={() => void push(first)}>{busy === first.id ? 'Pushing…' : 'Push draft to Zoho'}</Button>}
                      </>
                    ) : (
                      <span className="text-[12px] text-text-muted">Status: {state(first)}. Ask Admin to raise or change it.</span>
                    )}
                  </div>
                </>
              )}
            </section>
          )
        })}
      </div>}
      {msg && taxInvs.length === 0 && <p className="text-[12px] text-text">{msg}</p>}
      {seeAmounts && !props.paymentOnly && (
        <div>
          <button className="mb-2 text-[12px] font-medium text-link hover:underline" onClick={() => setOpen((v) => !v)}>{open ? 'Hide all documents' : 'Show all documents (add, edit, notes, receipts)'}</button>
          {open && <InvoicingPanel {...props} />}
        </div>
      )}
    </div>
  )
}
