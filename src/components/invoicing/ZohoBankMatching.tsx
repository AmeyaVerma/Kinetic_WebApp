import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { fmtDate } from '../../lib/dates'

interface Match { id: string; invoice_id: string; invoice_no: string; customer: string | null; balance: number; score: number; reason: string | null; status: string; error: string | null }
interface Line { txn_id: string; date: string | null; amount: number; account: string | null; description: string | null; reference: string | null; payee: string | null; matches: Match[] }
const inr = (v: number) => Number(v ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })

/**
 * Z5: bank lines Zoho shows as unmatched, with the ERP's proposed invoice. Accounts approves ONE match, then presses Write to Zoho (the only place the ERP
 * writes a payment into Zoho). Zoho is asked again first; if the line was matched there meanwhile, nothing is written. After Zoho accepts, the ERP receipt is recorded.
 */
export function ZohoBankMatching() {
  const [lines, setLines] = useState<Line[] | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const [pick, setPick] = useState<Record<string, string>>({})
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('zoho_bank_queue')
    if (error) { setLines(null); return }
    setLines((data as Line[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  const edgeErr = async (error: unknown) => {
    let text = (error as Error).message
    try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
    return /not found|failed to send|404/i.test(text) ? 'Zoho is not connected yet. Nothing was read or written.' : text
  }
  const sync = async () => {
    setBusy('sync'); setMsg('')
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'bank_sync' } })
    setBusy(''); setMsg(error ? await edgeErr(error) : String((data as { message?: string })?.message ?? '')); await load()
  }
  const decide = async (m: Match, ok: boolean) => {
    const { error } = await supabase.rpc('decide_bank_match', { p_match: m.id, p_approve: ok })
    setMsg(error ? error.message : ''); await load()
  }
  const manual = async (l: Line) => {
    const no = (pick[l.txn_id] ?? '').trim()
    if (!no) return
    const { data: inv } = await supabase.from('invoices').select('id').eq('invoice_no', no).maybeSingle()
    if (!inv) { setMsg(`No invoice numbered ${no}.`); return }
    const { error } = await supabase.rpc('propose_bank_match', { p_txn: l.txn_id, p_invoice: (inv as { id: string }).id })
    setMsg(error ? error.message : ''); setPick({ ...pick, [l.txn_id]: '' }); await load()
  }
  const write = async (l: Line, m: Match) => {
    if (!window.confirm(`Write this payment into Zoho?\n\nINR ${inr(l.amount)} received ${l.date ? fmtDate(l.date) : ''} against invoice ${m.invoice_no}.\nThis changes the books in Zoho.`)) return
    setBusy(m.id); setMsg('')
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'bank_write', match_id: m.id } })
    if (error) { setMsg(await edgeErr(error)); setBusy(''); await load(); return }
    const fin = await supabase.rpc('finish_bank_match', { p_match: m.id })
    setBusy('')
    setMsg(fin.error ? `${String((data as { message?: string })?.message ?? 'Written to Zoho.')} The ERP receipt is not recorded yet: ${fin.error.message}` : `${String((data as { message?: string })?.message ?? 'Written to Zoho.')} ERP receipt recorded.`)
    await load()
  }
  const record = async (m: Match) => {
    const { error } = await supabase.rpc('finish_bank_match', { p_match: m.id })
    setMsg(error ? error.message : 'ERP receipt recorded.'); await load()
  }

  if (lines === null) return null
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-heading">Bank lines to match (from Zoho)</p>
          <p className="text-xs text-muted">The ERP proposes, you approve one match, then write it to Zoho. Nothing is written without your click. Zoho is checked again just before.</p>
        </div>
        <Button size="sm" variant="secondary" disabled={busy === 'sync'} onClick={() => void sync()}>{busy === 'sync' ? 'Reading…' : 'Check bank lines'}</Button>
      </div>
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-heading">{msg}</p>}
      {!lines.length ? <p className="text-sm text-muted">No unmatched bank lines. Press Check bank lines to read Zoho.</p> : lines.map((l) => (
        <div key={l.txn_id} className="rounded-btn border border-line p-3 text-xs">
          <div className="flex flex-wrap justify-between gap-2">
            <span><b>INR {inr(l.amount)}</b> · {l.date ? fmtDate(l.date) : '—'} · {l.account ?? ''}</span>
            <span className="text-muted">{[l.payee, l.description, l.reference].filter(Boolean).join(' · ')}</span>
          </div>
          <div className="mt-2 space-y-1">
            {l.matches.length === 0 && <p className="text-muted">No proposal. Type an invoice number to match it by hand.</p>}
            {l.matches.map((m) => (
              <div key={m.id} className="flex flex-wrap items-center gap-2">
                <span><b>{m.invoice_no}</b> {m.customer ? `· ${m.customer}` : ''} · balance {inr(m.balance)} {m.reason ? `· ${m.reason}` : ''}</span>
                <span className="rounded-pill bg-surface-2 px-2 py-0.5">{m.status}</span>
                {m.error && <span className="text-er">{m.error}</span>}
                {m.status === 'Proposed' && <><Button size="sm" onClick={() => void decide(m, true)}>Approve</Button><Button size="sm" variant="ghost" onClick={() => void decide(m, false)}>Not this one</Button></>}
                {(m.status === 'Approved' || m.status === 'Failed') && <><Button size="sm" disabled={busy === m.id} onClick={() => void write(l, m)}>{busy === m.id ? 'Writing…' : m.status === 'Failed' ? 'Try writing again' : 'Write to Zoho'}</Button><Button size="sm" variant="ghost" onClick={() => void decide(m, false)}>Cancel</Button></>}
                {m.status === 'Writing' && <span className="text-muted">Being written… if this stays, press Check bank lines.</span>}
                {m.status === 'Written' && <Button size="sm" onClick={() => void record(m)}>Record the ERP receipt</Button>}
              </div>
            ))}
            {l.matches.every((m) => !['Approved', 'Writing', 'Written'].includes(m.status)) && (
              <div className="flex items-center gap-2 pt-1">
                <input value={pick[l.txn_id] ?? ''} onChange={(e) => setPick({ ...pick, [l.txn_id]: e.target.value })} placeholder="Invoice number" className="w-40 rounded-input border border-line bg-surface px-2 py-1" />
                <Button size="sm" variant="secondary" onClick={() => void manual(l)}>Match by hand</Button>
              </div>
            )}
          </div>
        </div>
      ))}
    </Card>
  )
}
