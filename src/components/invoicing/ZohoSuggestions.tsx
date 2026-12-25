import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { fmtDate } from '../../lib/dates'
import { MTick } from '../ui/motionKit'
import { motionOn } from '../../lib/motionKit'

const money = (cur: string | null, v: number | null) => `${cur || 'INR'} ${Number(v ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
const edgeErr = async (error: unknown) => {
  let text = (error as Error).message
  try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
  return /not found|failed to send|404/i.test(text) ? 'Zoho is not connected yet. Nothing was read.' : text
}

interface Pay { id: string; invoice_id: string; invoice_no: string | null; party_name: string | null; ff_shipment_id: string | null; amount: number; paid_on: string | null; reference: string | null; balance: number | null }

/**
 * Final decisions (Part D, more automation): every payment Zoho shows against an ERP invoice, in one list. Each is a SUGGESTION to mark the invoice paid:
 * Confirm records the receipt (the invoice becomes Paid or Part paid), Not this one drops it. Nothing is marked on its own. SQL 1163 (list) and 0295 (confirm).
 */
export function ZohoPaymentQueue() {
  const [rows, setRows] = useState<Pay[] | null>(null)
  const [ref, setRef] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  // RKS animation 53: a confirmed payment's row flashes and shows a tick before it leaves the list
  const [done, setDone] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('zoho_payment_suggestions_all')
    setRows(error ? null : ((data as Pay[]) ?? []))
  }, [])
  useEffect(() => { void load() }, [load])
  const confirm = async (s: Pay) => {
    const { error } = await supabase.rpc('confirm_zoho_payment', { p_suggestion: s.id, p_reference: ref[s.id] ?? null, p_mode: 'Bank transfer' })
    setMsg(error ? error.message : `Receipt recorded on ${s.invoice_no ?? 'the invoice'}.`)
    if (!error && motionOn()) { setDone(s.id); await new Promise((r) => window.setTimeout(r, 900)); setDone(null) }
    await load()
  }
  const dismiss = async (s: Pay) => {
    const { error } = await supabase.rpc('dismiss_zoho_payment', { p_suggestion: s.id })
    setMsg(error ? error.message : ''); await load()
  }
  if (!rows) return null
  return (
    <Card className="p-4">
      <p className="text-sm font-semibold text-heading">Payments seen in Zoho ({rows.length})</p>
      <p className="mb-2 text-[11px] text-muted">Zoho shows these payments against our invoices. Confirm to mark the invoice paid here; nothing is marked until you do.</p>
      {rows.length === 0 && <p className="text-[13px] text-muted">Nothing waiting.</p>}
      <ul className="divide-y divide-line">
        {rows.map((s) => (
          <li key={s.id} className={`flex flex-wrap items-center gap-2 py-1.5 text-[13px] ${done === s.id ? 'm-flash' : ''}`}>
            <span className="min-w-0 flex-1">
              {s.ff_shipment_id ? <Link className="font-mono text-link hover:underline" to={`/freight/${s.ff_shipment_id}?tab=invoicing&invoice=${s.invoice_id}`}>{s.invoice_no}</Link> : <b className="font-mono">{s.invoice_no}</b>}
              {' · '}{s.party_name ?? 'Customer'} · <b>{money('INR', s.amount)}</b>{s.paid_on ? ` on ${fmtDate(s.paid_on)}` : ''}{s.reference ? ` (ref ${s.reference})` : ''}
              {s.balance != null && <span className="text-muted"> · balance {money('INR', s.balance)}</span>}
            </span>
            {!s.reference && <input value={ref[s.id] ?? ''} onChange={(e) => setRef({ ...ref, [s.id]: e.target.value })} placeholder="UTR / reference" aria-label="UTR or reference" className="w-36 rounded-input border border-line bg-surface px-2 py-1 text-[12px]" />}
            {done === s.id ? <span className="m-pop inline-flex items-center gap-1 font-semibold text-success"><MTick size={13} />Paid</span> : <>
              <Button size="sm" onClick={() => void confirm(s)}>Mark paid</Button>
              <Button size="sm" variant="ghost" onClick={() => void dismiss(s)}>Not this one</Button>
            </>}
          </li>
        ))}
      </ul>
      {msg && <p className="mt-2 text-[12px] text-muted">{msg}</p>}
    </Card>
  )
}

interface Bill { id: string; bill_number: string | null; reference: string | null; vendor: string | null; date: string | null; total: number | null; currency: string | null; zoho_status: string | null; status: string; suggested_on: string | null; ff_id: string | null; ff_ref: string | null; line_booking_no: string | null; customer: string | null }

/**
 * Final decisions (Part D, more automation): vendor bills read from Zoho, each with the booking whose line booking number or BL appears on it,
 * as a SUGGESTION. Confirm records the booking against the Zoho bill; another booking can be typed instead; nothing is matched on its own and nothing
 * is written to Zoho. "Read Zoho bills" asks the zoho-invoice edge function (read only). SQL 1163.
 */
export function ZohoBillMatches() {
  const [rows, setRows] = useState<Bill[] | null>(null)
  const [other, setOther] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('zoho_bill_feed_queue')
    setRows(error ? null : ((data as Bill[]) ?? []))
  }, [])
  useEffect(() => { void load() }, [load])
  const sync = async () => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'bills_sync' } })
    setBusy(false); setMsg(error ? await edgeErr(error) : String((data as { message?: string })?.message ?? '')); await load()
  }
  const decide = async (b: Bill, ok: boolean) => {
    let ff: string | null = null
    const typed = (other[b.id] ?? '').trim()
    if (ok && typed) {
      const { data } = await supabase.from('ff_shipments').select('id').or(`ref.eq.${typed},line_booking_no.eq.${typed}`).is('deleted_at', null).limit(1)
      ff = ((data as { id: string }[] | null) ?? [])[0]?.id ?? null
      if (!ff) { setMsg(`No booking with number ${typed}.`); return }
    }
    const { error } = await supabase.rpc('decide_zoho_bill_booking', { p_id: b.id, p_confirm: ok, p_ff: ff })
    setMsg(error ? error.message : ''); await load()
  }
  if (!rows) return null
  const waiting = rows.filter((r) => r.status === 'Waiting')
  const none = rows.filter((r) => r.status !== 'Waiting')
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex-1 text-sm font-semibold text-heading">Zoho bills to match to a booking ({rows.length})</p>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void sync()}>{busy ? 'Reading…' : 'Read Zoho bills'}</Button>
      </div>
      <p className="mb-2 text-[11px] text-muted">The booking is suggested from the line booking number or BL on the Zoho bill. Confirm it, or type another booking number. Nothing is matched until you confirm.</p>
      {rows.length === 0 && <p className="text-[13px] text-muted">Nothing waiting.</p>}
      <ul className="divide-y divide-line">
        {[...waiting, ...none].map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-2 py-1.5 text-[13px]">
            <span className="min-w-0 flex-1">
              <b className="font-mono">{b.bill_number ?? 'Zoho bill'}</b> · {b.vendor ?? 'Vendor'} · {money(b.currency, b.total)}{b.date ? ` · ${fmtDate(b.date)}` : ''}
              {b.ff_id
                ? <span> → <Link className="font-mono text-link hover:underline" to={`/freight/${b.ff_id}`}>{b.ff_ref}</Link> <span className="text-muted">({b.suggested_on}{b.line_booking_no ? ` ${b.line_booking_no}` : ''}{b.customer ? ` · ${b.customer}` : ''})</span></span>
                : <span className="text-muted"> · no booking found{b.reference ? ` for "${b.reference}"` : ''}</span>}
            </span>
            <input value={other[b.id] ?? ''} onChange={(e) => setOther({ ...other, [b.id]: e.target.value })} placeholder={b.ff_id ? 'Or another booking no.' : 'Booking no.'} aria-label="Booking number" className="w-40 rounded-input border border-line bg-surface px-2 py-1 text-[12px]" />
            <Button size="sm" disabled={!b.ff_id && !(other[b.id] ?? '').trim()} onClick={() => void decide(b, true)}>Confirm</Button>
            <Button size="sm" variant="ghost" onClick={() => void decide(b, false)}>Not this one</Button>
          </li>
        ))}
      </ul>
      {msg && <p className="mt-2 text-[12px] text-muted">{msg}</p>}
    </Card>
  )
}
