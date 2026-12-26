import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Modal } from '../../../components/ui/Modal'
import { Banner, Empty, BTN, BTN_MAIN, FIELD, FILE, LABEL, MONO, ROWS } from '../../../components/portalShell/PortalShell'
import { fetchDownloadUrl, startDownload } from '../../../lib/portalDownload'
import { notePortal } from '../../../components/portalShell/portalApi'
import { invoiceState } from '../../../lib/portalStatus'
import { day, loadRksBank, money, PROOF_TYPES, reportPayments, type RksBank, type RksInvoice } from './rksPortal'

/**
 * Pay now (Siddharth, 26 Dec 2026): "they can pay through the erp but not really". There is no payment gateway: the customer sees our bank details,
 * pays by bank transfer, then gives the UTR for one or several invoices. Finance checks the bank and records the payment (SQL 3470).
 */
const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
const nameOf = (i: RksInvoice) => i.invoiceNo ?? i.docKind
const sum = (xs: number[]) => Math.round(xs.reduce((a, x) => a + x, 0) * 100) / 100

interface ListProps { invoices: RksInvoice[]; tenantId: string; companyShort: string; onChanged: () => void; withBooking?: boolean; empty: string }

/** The invoice rows, on the Invoices page and inside a shipment: Pay now on each one, or tick several and pay them together. */
export function InvoiceList({ invoices, tenantId, companyShort, onChanged, withBooking, empty }: ListProps) {
  const [ticked, setTicked] = useState<string[]>([])
  const [paying, setPaying] = useState<RksInvoice[] | null>(null)
  const [sent, setSent] = useState('')
  const [err, setErr] = useState('')
  const open = invoices.filter((i) => i.payable)
  const chosen = open.filter((i) => ticked.includes(i.id))
  // one bank transfer is in one currency, so the first tick decides it
  const currency = chosen[0]?.currency
  const same = open.filter((i) => i.currency === (currency ?? open[0]?.currency))
  const many = open.some((i) => open.some((x) => x.id !== i.id && x.currency === i.currency))
  const all = same.length > 0 && chosen.length === same.length
  const pdf = async (id: string) => { setErr(''); try { startDownload(await fetchDownloadUrl({ invoice_id: id })); notePortal('Downloaded', `Invoice ${invoices.find((x) => x.id === id)?.invoiceNo ?? ''}`) } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open the invoice.') } }
  const t = todayIst()
  return (
    <>
      {sent && <div className="px-5 pt-4"><Banner tone="ok">{sent}</Banner></div>}
      {err && <p className="px-5 pt-3 text-[13px] text-danger" role="alert">{err}</p>}
      {invoices.length === 0 ? <Empty>{empty}</Empty> : <>
      {many && (
        <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-2.5" data-testid="pay-bar">
          <label className="inline-flex cursor-pointer items-center gap-2.5 text-[13px]">
            <input type="checkbox" className="h-4 w-4" checked={all} onChange={() => setTicked(all ? [] : same.map((i) => i.id))} />
            {chosen.length ? <span><b>{chosen.length}</b> selected · <b className="tabular-nums">{money(sum(chosen.map((i) => i.balance)), currency)}</b></span> : 'Select all to pay together'}
          </label>
          {chosen.length > 1 && <button type="button" className={BTN_MAIN} onClick={() => setPaying(chosen)}>Pay {chosen.length} invoices</button>}
        </div>
      )}
      <ul className={ROWS}>
        {invoices.map((i) => {
          const st = invoiceState(i, t)
          const other = !!currency && currency !== i.currency
          return (
            <li key={i.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              {many && (i.payable
                ? <input type="checkbox" className="h-4 w-4 disabled:opacity-40" aria-label={`Select ${nameOf(i)}`} checked={ticked.includes(i.id)} disabled={other}
                    title={other ? 'Rupee and dollar invoices are paid separately' : undefined}
                    onChange={() => setTicked((v) => (v.includes(i.id) ? v.filter((x) => x !== i.id) : [...v, i.id]))} />
                : <span className="w-4" aria-hidden />)}
              <div className={`min-w-0 flex-1 ${many ? 'max-sm:basis-[80%]' : 'max-sm:basis-full'}`}>
                <p className={`${MONO} font-semibold`}>{nameOf(i)}</p>
                <p className="text-[13px] text-text-muted">
                  {withBooking && i.bookingRef ? <span className={MONO}>{i.bookingRef} · </span> : null}
                  {i.docKind && i.docKind !== 'Tax Invoice' ? `${i.docKind} · ` : ''}
                  {i.docKind === 'Credit Note' ? `${day(i.invoiceDate)} · taken off your invoice` : st === 'paid' ? i.noPaidDate ? 'Paid' : `Paid ${day(i.paidAt)}` : st === 'sent' ? `You sent UTR ${i.reported?.reference ?? ''}${i.reported?.on ? ` on ${day(i.reported.on)}` : ''}` : <>Due {day(i.dueDate)}{st === 'overdue' && <span className="font-medium text-danger"> · Overdue</span>}</>}
                </p>
              </div>
              <p className="text-right text-[14px] font-semibold tabular-nums max-sm:mr-auto max-sm:text-left">
                {money(st === 'paid' || i.docKind === 'Credit Note' ? i.amount : i.balance, i.currency)}
                {st !== 'paid' && i.docKind !== 'Credit Note' && i.balance < i.amount && <span className="block text-fs-caption font-normal text-text-muted">left of {money(i.amount, i.currency)}</span>}
              </p>
              {i.hasPdf && <button type="button" onClick={() => void pdf(i.id)} className={BTN}>PDF</button>}
              {i.payable && <button type="button" onClick={() => { setSent(''); setPaying([i]) }} className={chosen.length > 1 ? BTN : BTN_MAIN}>Pay now</button>}
              {st === 'sent' && <span className="text-[13px] text-text-muted">We are checking your payment</span>}
            </li>
          )
        })}
      </ul></>}
      {paying && <PayNow invoices={paying} tenantId={tenantId} companyShort={companyShort} onClose={() => setPaying(null)}
        onDone={() => { setPaying(null); setTicked([]); setSent(`Thank you. ${companyShort} has your UTR and will mark ${paying.length > 1 ? 'the invoices' : 'the invoice'} paid once the money is in our bank.`); onChanged() }} />}
    </>
  )
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false)
  const copy = () => void navigator.clipboard?.writeText(value).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1500) }, () => undefined)
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
      <div className="min-w-0"><dt className="text-fs-caption text-text-muted">{label}</dt><dd className="break-words text-[14px] font-semibold tabular-nums">{value}</dd></div>
      <button type="button" onClick={copy} className={BTN} aria-label={`Copy ${label}`}>{done ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />} {done ? 'Copied' : 'Copy'}</button>
    </div>
  )
}

function PayNow({ invoices, tenantId, companyShort, onClose, onDone }: { invoices: RksInvoice[]; tenantId: string; companyShort: string; onClose: () => void; onDone: () => void }) {
  const currency = invoices[0].currency
  const [step, setStep] = useState<'bank' | 'utr'>('bank')
  const [bank, setBank] = useState<RksBank | null | undefined>(undefined)
  const [paidOn, setPaidOn] = useState(todayIst())
  const [amounts, setAmounts] = useState<Record<string, string>>(() => Object.fromEntries(invoices.map((i) => [i.id, String(i.balance)])))
  const [utr, setUtr] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    let on = true
    void loadRksBank(currency).then((b) => { if (on) setBank(b) }).catch((e: unknown) => { if (on) { setBank(null); setErr(e instanceof Error ? e.message : 'Could not load the bank details.') } })
    return () => { on = false }
  }, [currency])
  const total = sum(invoices.map((i) => i.balance))
  const items = invoices.map((i) => ({ invoice: i.id, amount: Number(amounts[i.id]) }))
  const paid = sum(items.map((x) => x.amount || 0))
  const over = invoices.find((i) => Number(amounts[i.id]) > i.balance + 0.005)
  const ready = utr.trim().length >= 6 && !!paidOn && items.every((x) => x.amount > 0) && !over
  const submit = async () => {
    setBusy(true); setErr('')
    try { await reportPayments(items, paidOn, utr.trim(), file ? { file, tenantId } : undefined); onDone() } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }
  const field = `mt-1 ${FIELD}`
  const title = invoices.length > 1 ? `Pay ${invoices.length} invoices` : `Pay ${nameOf(invoices[0])}`
  if (step === 'bank') {
    return (
      <Modal open onClose={onClose} title={title} subtitle={`Step 1 of 2. Transfer the money to ${companyShort}.`}
        footer={<><button type="button" onClick={onClose} className={BTN}>Pay later</button><button type="button" onClick={() => { setErr(''); setStep('utr') }} className={BTN_MAIN}>I have paid, enter UTR</button></>}>
        <p className="text-[13px] text-text-muted">Amount to transfer</p>
        <p className="mb-3 text-[24px] font-semibold tabular-nums">{money(total, currency)}</p>
        {invoices.length > 1 && (
          <ul className="mb-4 space-y-1 text-[13px]">{invoices.map((i) => <li key={i.id} className="flex justify-between gap-3"><span className={MONO}>{nameOf(i)}</span><span className="tabular-nums">{money(i.balance, currency)}</span></li>)}</ul>
        )}
        {bank === undefined ? <p className="text-[13px] text-text-muted">Loading the bank details…</p> : !bank ? (
          <Banner tone="warn">{err || `Our ${currency} bank details are not here yet. Please ask ${companyShort} for them before you pay.`}</Banner>
        ) : (
          <dl className="divide-y divide-line rounded-card border border-line" data-testid="pay-bank">
            <CopyRow label="Account name" value={bank.beneficiary} />
            <CopyRow label="Bank" value={bank.bank} />
            <CopyRow label="Account number" value={bank.account} />
            {bank.code && <CopyRow label={bank.codeLabel} value={bank.code} />}
          </dl>
        )}
        <p className="mt-3 text-[13px] text-text-muted">Pay from your bank, then come back here with the UTR. You can do that now or later.</p>
      </Modal>
    )
  }
  return (
    <Modal open onClose={onClose} title={title} subtitle="Step 2 of 2. Tell us the UTR of your transfer."
      footer={<><button type="button" onClick={() => { setErr(''); setStep('bank') }} className={BTN}>Back to bank details</button><button type="button" disabled={busy || !ready} onClick={() => void submit()} className={BTN_MAIN}>{busy ? 'Sending…' : 'Send UTR'}</button></>}>
      <label className={`mb-3 ${LABEL}`}>UTR or cheque number<input value={utr} onChange={(e) => setUtr(e.target.value)} maxLength={60} autoFocus className={field} /></label>
      <label className={`mb-3 ${LABEL}`}>Paid on<input type="date" value={paidOn} max={todayIst()} onChange={(e) => setPaidOn(e.target.value)} className={field} /></label>
      {invoices.map((i) => (
        <label key={i.id} className={`mb-3 ${LABEL}`}>Amount paid{invoices.length > 1 ? ` for ${nameOf(i)}` : ''} ({currency})
          <input inputMode="decimal" value={amounts[i.id]} onChange={(e) => setAmounts((v) => ({ ...v, [i.id]: e.target.value.replace(/,/g, '') }))} className={field} />
        </label>
      ))}
      {invoices.length > 1 && <p className="mb-3 text-[13px]">Total of this transfer: <b className="tabular-nums">{money(paid, currency)}</b></p>}
      <p className="mb-3 text-[13px] text-text-muted">If you cut TDS, enter the amount you actually sent.</p>
      <label className={LABEL}>Payment advice or screenshot (optional, PDF or photo, up to 10 MB)
        <input type="file" accept={PROOF_TYPES.join(',')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={FILE} />
      </label>
      {over && <p className="mt-3 text-[13px] text-danger" role="alert">The amount for {nameOf(over)} is more than the {money(over.balance, currency)} left to pay.</p>}
      {err && <p className="mt-3 text-[13px] text-danger" role="alert">{err}</p>}
    </Modal>
  )
}
