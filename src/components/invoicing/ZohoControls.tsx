import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { invokeZohoPush } from '../finance/zohoPush'
import { Button } from '../ui/Button'
import type { InvoiceRow } from './InvoiceEditor'
import { useFfKind } from '../../lib/company'

const STATUS_CLS: Record<string, string> = {
  Draft: 'bg-was text-wa', Sent: 'bg-ins text-in', Paid: 'bg-oks text-ok',
  Overdue: 'bg-[#FECACA] text-er', Void: 'bg-[#F3F4F6] text-[#6B7280]',
}

/**
 * The Zoho button on an invoice (REQ-174 to REQ-176). The rule is in the database: a draft is saved in Zoho only for a
 * created Tax Invoice, once, unless an Admin recorded an exception on this invoice with a reason. The button just
 * mirrors that, and shows the server's refusal if it is asked anyway.
 */
export function ZohoControls({ invoice, isAdmin, canPush, onChanged }: { invoice: InvoiceRow; isAdmin: boolean; canPush: boolean; onChanged: () => void | Promise<void> }) {
  const isRks = useFfKind() === 'rks'
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')

  const created = invoice.doc_kind === 'Tax Invoice' && !!invoice.locked_at
  const allowed = created || !!invoice.zoho_exception_at

  const call = async (action: 'push' | 'refresh') => {
    setBusy(true)
    setMsg('')
    const { data, error } = action === 'push' ? await invokeZohoPush(invoice.id) : await supabase.functions.invoke('zoho-invoice', { body: { invoice_id: invoice.id, action } })
    setBusy(false)
    if (error) {
      let text = error.message
      try {
        const body = await (error as unknown as { context?: Response }).context?.json()
        if (body?.error) text = body.error
      } catch { /* keep the generic text */ }
      setMsg(/not found|failed to send|404/i.test(text) ? 'Zoho is not connected yet. Nothing was sent.' : text)
      return
    }
    setMsg((data as { message?: string })?.message ?? '')
    await onChanged()
  }

  if (invoice.zoho_invoice_id) {
    const st = invoice.zoho_status ?? 'Draft'
    return (
      <div className="flex items-center gap-2 text-sm">
        <span className="font-mono font-semibold text-heading">{invoice.zoho_invoice_number ?? invoice.zoho_invoice_id}</span>
        <span className={`rounded-badge px-2 py-0.5 text-[11px] font-semibold ${STATUS_CLS[st] ?? STATUS_CLS.Draft}`}>{st}</span>
        <a href="https://books.zoho.in/app" target="_blank" rel="noreferrer" className="font-semibold text-primary hover:underline">Zoho ↗</a>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void call('refresh')}>Refresh</Button>
        {msg && <span className="text-xs text-muted">{msg}</span>}
      </div>
    )
  }

  // 21 Dec (Sudarshan Sir via Siddharth): on RKS linking to Zoho is Admin-only (SQL 0833); staff see why instead of nothing
  if (!canPush) return isRks && created ? <span className="text-[11px] text-muted" data-testid="zoho-admin-only">Not in Zoho yet. An Admin links it.</span> : null
  // RKS: a proforma never goes to Zoho and shows no Zoho button, not even the Admin exception. 19 Dec (Ameya): the hint line
  // "Zoho: press Create Tax Invoice first..." is removed; the Zoho link simply appears once the Tax Invoice is made.
  if (isRks && invoice.doc_kind !== 'Tax Invoice') return null
  // A draft shows no Zoho button. Only an Admin sees the way to allow one with a reason (logged); everybody else sees nothing here.
  if (!allowed && !isAdmin) return null
  return (
    <div className="flex flex-col items-end gap-1">
      {allowed && (
        <Button size="sm" disabled={busy} className="disabled:opacity-50" onClick={() => void call('push')}>
          {busy ? 'Linking…' : 'Link to Zoho'}
        </Button>
      )}
      {invoice.zoho_exception_at && <span className="text-[11px] text-accent-orange">Admin exception: {invoice.zoho_exception_reason}</span>}
      {!allowed && isAdmin && !asking && (
        <button className="text-[11px] text-link hover:underline" onClick={() => setAsking(true)}>Allow a Zoho draft before the Tax Invoice…</button>
      )}
      {asking && (
        <div className="flex items-center gap-1">
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, logged)" className="w-56 rounded-input border border-line bg-surface px-2 py-1 text-[11px]" />
          <Button
            size="sm"
            variant="secondary"
            disabled={!reason.trim()}
            className="disabled:opacity-50"
            onClick={async () => {
              const { error } = await supabase.rpc('allow_zoho_before_tax', { p_id: invoice.id, p_reason: reason })
              setMsg(error ? error.message : 'Exception recorded for this invoice.')
              if (!error) { setAsking(false); setReason(''); await onChanged() }
            }}
          >
            Record
          </Button>
        </div>
      )}
      {msg && <span className="max-w-xs text-right text-[11px] text-muted">{msg}</span>}
    </div>
  )
}
