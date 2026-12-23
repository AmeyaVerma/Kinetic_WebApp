import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDate } from '../../lib/dates'
import { uploadProblem } from '../../lib/uploadRules'
import { Button } from '../ui/Button'

export interface ZohoPayment { id: string; date: string; amount: number; left: number; payee: string | null; reference: string | null; currency: string | null }
type Out = { data?: unknown; error: { message: string } | null }

const box = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-[16px] text-heading md:text-[13px]'
export const cash = (v: number, cur?: string | null) => `${cur || 'INR'} ${Number(v).toLocaleString(cur === 'USD' ? 'en-US' : 'en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** Lines of the Zoho bank feed with something left to match: pick one, set the amount. A payment can be shared over several documents. */
export function ZohoPayPicker({ load, save, start, forWhat, made, advice, onError, reloadKey }: {
  load: (q: string) => PromiseLike<Out>
  /** true when it was linked */
  save: (p: ZohoPayment, amount: number, advice: File | null) => Promise<boolean>
  /** the amount offered for a picked line */
  start: (p: ZohoPayment) => number
  forWhat: string
  /** money we paid (else money received) */
  made: boolean
  /** the payment advice is needed (RKS and Kinetic: no payment is marked without it) */
  advice?: boolean
  onError: (t: string) => void
  reloadKey: string
}) {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<ZohoPayment[] | null>(null)
  const [pick, setPick] = useState<ZohoPayment | null>(null)
  const [amt, setAmt] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    const t = setTimeout(() => void Promise.resolve(load(q)).then(({ data, error }) => {
      if (!live) return
      if (error) onError(error.message); else setRows((data as ZohoPayment[]) ?? [])
    }), q ? 300 : 0)
    return () => { live = false; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, reloadKey])
  const n = Number(amt)
  const why = !(n > 0) || (!!pick && n > Number(pick.left) + 0.005) ? 'Enter an amount up to what is left' : advice && !file ? 'Attach the payment advice' : undefined
  return (
    <div className="mt-2 rounded-btn border border-line bg-surface-2/50 p-3" data-testid="purchase-pay-picker">
      {pick ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-heading"><b className="font-semibold">{pick.payee ?? 'Payment'}</b> · {fmtDate(pick.date)}<span className="block text-xs text-muted">{cash(pick.left, pick.currency)} left to match{pick.reference ? ` · ${pick.reference}` : ''}</span></p>
          <label className="flex items-center gap-2 text-xs text-muted">Amount for {forWhat} ({pick.currency || 'INR'})<input type="number" min="0" step="any" value={amt} onChange={(e) => setAmt(e.target.value)} className={`w-36 text-right tabular-nums ${box}`} /></label>
          {advice && <label className="flex items-center gap-2 text-xs text-muted">Payment advice<input type="file" accept="application/pdf,image/jpeg,image/png" aria-label="Payment advice" className="max-w-[14rem] text-xs" onChange={(e) => {
            const f = e.target.files?.[0] ?? null; const p = f ? uploadProblem(f) : null
            if (p) { onError(p); e.target.value = ''; setFile(null) } else setFile(f)
          }} /></label>}
          <Button size="sm" disabled={busy || !!why} why={why} data-testid="purchase-pay-save" onClick={async () => { setBusy(true); await save(pick, n, file); setBusy(false) }}>{busy ? 'Linking…' : 'Link payment'}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPick(null)}>Back</Button>
        </div>
      ) : (
        <>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={made ? 'Search payments made by vendor, reference or amount' : 'Search money received by customer, reference or amount'} aria-label="Search Zoho payments" className={`w-full ${box}`} />
          {rows === null ? <p className="pt-2 text-muted">Looking…</p> : !rows.length ? <p className="pt-2 text-muted">No unmatched payment found. New payments appear after the next Zoho bank sync.</p> : (
            <ul className="mt-2 max-h-64 divide-y divide-line overflow-y-auto">
              {rows.map((p) => (
                <li key={p.id}><button type="button" className="flex w-full flex-wrap items-baseline justify-between gap-x-3 px-1 py-2 text-left hover:bg-hov" onClick={() => { setPick(p); setAmt(String(Math.round(start(p) * 100) / 100)) }}>
                  <span className="min-w-0"><b className="font-semibold text-heading">{p.payee ?? 'Payment'}</b><span className="block text-xs text-muted">{[fmtDate(p.date), p.reference].filter(Boolean).join(' · ')}</span></span>
                  <span className="text-right tabular-nums text-heading">{cash(p.amount, p.currency)}{Number(p.left) < Number(p.amount) - 0.005 && <span className="block text-xs text-muted">{cash(p.left, p.currency)} left</span>}</span>
                </button></li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

interface PayState { may: boolean; direction?: 'in' | 'out'; open?: number; currency?: string; admin?: boolean; linked: { id: string; kind: string; date: string; amount: number; payee: string | null; reference: string | null }[] }

/**
 * A sales invoice, debit note or credit note and its Zoho payments (Siddharth, 23 Dec, SQL 2880), with or without a booking. Money received is
 * recorded as an ordinary payment, so it needs its payment advice; a credit note takes the refund we paid. Shown only to people who can match the bank.
 */
export function InvoicePayments({ invoiceId, savedAt, onChanged }: { invoiceId: string; savedAt?: string | null; onChanged: () => void }) {
  const [s, setS] = useState<PayState | null>(null)
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const read = async () => { const { data, error } = await supabase.rpc('invoice_payment_state', { p_invoice: invoiceId }); if (alive.current) setS(error ? null : (data as PayState)) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void read() }, [invoiceId, savedAt])
  if (!s || (!s.may && !s.linked.length)) return null
  const out = s.direction === 'out'
  const save = async (p: ZohoPayment, amount: number, advice: File | null) => {
    setMsg(null)
    let res: Out
    if (out) res = await supabase.rpc('invoice_payment_link', { p_invoice: invoiceId, p_txn: p.id, p_amount: amount })
    else {
      const path = `${useAuthStore.getState().activeCompanyId}/receipts/${invoiceId}/${Date.now()}-${(advice?.name ?? 'advice').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)}`
      const up = advice ? await supabase.storage.from('ff-doc-files').upload(path, advice, { contentType: advice.type, upsert: false }) : null
      if (up?.error) { setMsg({ ok: false, text: up.error.message }); return false }
      res = await supabase.rpc('bank_record_receipt', { p_txn: p.id, p_invoice: invoiceId, p_amount: amount, p_on: null, p_mode: null, p_reference: null, p_tds: 0, p_proof_path: advice ? path : null, p_proof_name: advice?.name ?? null, p_note: null })
    }
    if (res.error) { setMsg({ ok: false, text: res.error.message }); return false }
    const tds = Number((res.data as { tds?: number } | null)?.tds ?? 0)
    setMsg({ ok: true, text: out ? 'Refund linked.' : `Payment linked and recorded.${tds > 0 ? ` ${cash(tds, s.currency)} was taken as TDS.` : ''}` })
    setOpen(false); await read(); onChanged()
    return true
  }
  return (
    <section className="space-y-2 rounded-card border border-line bg-surface p-4 text-[13px]" aria-label="Zoho payment" data-testid="invoice-payments">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-heading">{out ? 'Zoho refund' : 'Zoho payment'}{s.may && <span className="ml-2 font-normal text-muted">{cash(Number(s.open ?? 0), s.currency)} open</span>}</h3>
        {s.may && <Button size="sm" variant="secondary" data-testid="invoice-pay-link" onClick={() => setOpen(!open)}>{open ? 'Close' : out ? 'Link the refund paid' : 'Link Zoho payment'}</Button>}
      </div>
      {s.linked.map((p) => (
        <p key={p.id} className="text-xs text-muted">{out ? 'Refunded' : 'Received'} <b className="font-semibold tabular-nums text-heading">{cash(p.amount, s.currency)}</b> on {fmtDate(p.date)}{p.payee ? ` ${out ? 'to' : 'from'} ${p.payee}` : ''}{p.reference ? ` · ${p.reference}` : ''}
          {(s.admin || p.kind !== 'receipt') && <button type="button" className="ml-2 font-semibold text-link hover:underline" onClick={async () => { const { error } = await supabase.rpc('bank_unlink', { p_link: p.id, p_reason: 'Unlinked from the invoice' }); setMsg(error ? { ok: false, text: error.message } : { ok: true, text: 'Payment unlinked.' }); await read(); onChanged() }}>Unlink</button>}</p>
      ))}
      {open && s.may && <ZohoPayPicker reloadKey={invoiceId} made={out} advice={!out} forWhat={out ? 'this credit note' : 'this invoice'} onError={(text) => setMsg({ ok: false, text })}
        load={(q) => supabase.rpc('invoice_payment_lines', { p_invoice: invoiceId, p_q: q || null })} start={(p) => Math.min(Number(s.open ?? p.left), Number(p.left))} save={save} />}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'text-ok' : 'text-er'}>{msg.text}</p>}
    </section>
  )
}
