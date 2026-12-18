import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'
import { isMissingInDb, zohoFunctionError } from '../../lib/zohoErrors'
import { useCurrentUser } from '../../store/useAuthStore'

interface Item { invoice_id: string; invoice_no: string | null; kind: string; erp: string | null; zoho: string | null }
interface Summary { ran: boolean; ran_at?: string; source?: string; checked?: number; mismatches?: number; items?: Item[]; pending_payments?: number }

/**
 * Z4: the Zoho check card on Home. Runs every night and on "Check now". Shows how many invoices differ from Zoho and how many payments
 * Zoho shows that nobody has confirmed yet. Read-only on Zoho. Hidden for people who may not read the check.
 */
export function ZohoCheckCard() {
  const admin = useCurrentUser()?.role === 'admin'
  const [s, setS] = useState<Summary | null>(null)
  const [denied, setDenied] = useState(false)
  // Zoho data: the database part of the check is not installed yet (SQL 0295); say so instead of hiding the card
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [open, setOpen] = useState(false)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('zoho_check_summary')
    if (error) { if (isMissingInDb(error)) setMissing(true); else setDenied(true); return }
    setS(data as Summary)
  }, [])
  useEffect(() => { void load() }, [load])
  const run = async () => {
    setBusy(true); setMsg('')
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'money_check', source: 'manual' } })
    setBusy(false)
    if (error) { setMsg(await zohoFunctionError(error)); return }
    setMsg(String((data as { message?: string })?.message ?? '')); await load()
  }
  if (missing && admin) return (
    <Card className="p-4">
      <div className="text-xs font-medium text-mut">Zoho check</div>
      <div className="my-1.5 text-sm text-muted">The Zoho check is not set up in the database yet, so no Zoho figures can show here. It needs SQL 0295 applied.</div>
    </Card>
  )
  if (missing || denied || !s) return null
  const bad = s.mismatches ?? 0
  return (
    <Card className="p-4">
      <div className="text-xs font-medium text-mut">Zoho check</div>
      {!s.ran ? <div className="my-1.5 text-sm text-muted">Not run yet.</div> : (
        <>
          <div className={`my-1.5 text-[28px] font-bold leading-tight ${bad ? 'text-er' : 'text-heading'}`}>{bad ? `${bad} differ` : 'All match'}</div>
          <div className="text-xs text-mut">{s.checked} invoice(s) checked · {fmtDateTime(s.ran_at as string)}{s.source === 'nightly' ? ' (nightly)' : ''}</div>
          {!!s.pending_payments && <div className="mt-1 text-xs font-semibold text-accent-orange">{s.pending_payments} payment(s) in Zoho waiting for you to confirm (open the invoice)</div>}
        </>
      )}
      {bad > 0 && (
        <>
          <button className="mt-1 text-xs text-link hover:underline" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} differences</button>
          {open && <ul className="mt-1 space-y-0.5 text-xs">{(s.items ?? []).map((i, k) => <li key={k}><b>{i.invoice_no ?? '—'}</b> · {i.kind}{i.erp || i.zoho ? ` (ERP ${i.erp ?? '—'} / Zoho ${i.zoho ?? '—'})` : ''}</li>)}</ul>}
        </>
      )}
      <div className="mt-2"><Button size="sm" variant="secondary" disabled={busy} onClick={() => void run()}>{busy ? 'Checking…' : 'Check now'}</Button><span className="ml-2 text-[11px] text-muted">Compares our invoices with Zoho. Changes nothing.</span></div>
      {msg && <p className="mt-1 text-xs text-muted">{msg}</p>}
    </Card>
  )
}
