import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { assertActiveCompany } from '../../store/useAuthStore'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Pill } from '../ui/Pill'
import { TextInput } from '../ui/Field'

/**
 * F7 (K20): go-live readiness. Every row is computed by the server (readiness_checks); nothing is ticked by hand.
 * Clear test data and Reset counters are here with a DRY RUN that changes nothing. The real run asks for a reason and the company code and runs once;
 * it is for go-live only, when Ameya says so.
 */
export interface Check { key: string; label: string; detail: string; status: 'ok' | 'fail' | 'na' | 'info'; blocking: boolean; link: string }

export function useReadiness() {
  const [rows, setRows] = useState<Check[] | null>(null)
  const [at, setAt] = useState<Date | null>(null)
  const [err, setErr] = useState('')
  const run = useCallback(async () => {
    await assertActiveCompany()
    const { data, error } = await supabase.rpc('readiness_checks')
    if (error) setErr(error.message); else { setErr(''); setRows((data as Check[]) ?? []); setAt(new Date()) }
  }, [])
  useEffect(() => { void run() }, [run])
  return { rows, at, err, run }
}

/** A refused dry run reads as a sentence; anything else stays as the list of what would change. */
function plain(data: unknown): string {
  const d = data as { refused?: boolean; why?: string; real_documents?: Record<string, number> } | null
  if (d && d.refused) {
    const r = d.real_documents ?? {}
    return `Not possible: ${d.why ?? 'real documents already exist'} Real documents: ${Object.entries(r).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}.`
  }
  return JSON.stringify(data, null, 2)
}

const TONE = { ok: 'ok', fail: 'er', na: 'nu', info: 'nu' } as const
const WORD = { ok: 'Green', fail: 'Not ready', na: 'Not available yet', info: 'Reminder' } as const

export function ReadinessTab() {
  const { rows, at, err, run } = useReadiness()
  const [plan, setPlan] = useState({ plan: '', days: '', note: '' })
  const [msg, setMsg] = useState('')

  const saveBackup = async () => {
    await assertActiveCompany()
    const { error } = await supabase.rpc('set_backup_confirmation', { p_plan: plan.plan, p_days: Number(plan.days), p_note: plan.note })
    setMsg(error ? error.message : 'Backup confirmation saved.'); if (!error) await run()
  }
  const green = rows?.filter((r) => r.blocking && r.status === 'ok').length ?? 0
  const total = rows?.filter((r) => r.blocking).length ?? 0

  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-heading">{rows ? `${green} of ${total} checks green` : 'Checking…'}{at ? <span className="ml-2 text-xs font-normal text-muted">Last checked {at.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST</span> : null}</p>
          <Button size="sm" variant="secondary" onClick={() => void run()}>Check again</Button>
        </div>
        {err && <p className="text-xs text-er">{err}</p>}
        <div className="divide-y divide-line">
          {(rows ?? []).map((r) => (
            <div key={r.key} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1"><p className="text-sm font-medium text-heading">{r.label}{!r.blocking && <span className="ml-1 text-[11px] font-normal text-muted">(not blocking)</span>}</p><p className="text-xs text-muted">{r.detail}</p></div>
              <div className="flex items-center gap-2"><Pill tone={TONE[r.status]}>{WORD[r.status]}</Pill>{r.status !== 'ok' && <Link to={r.link} className="text-xs font-medium text-link hover:underline">Fix →</Link>}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <p className="text-sm font-semibold text-heading">Backup confirmation</p>
        <p className="text-xs text-muted">Fill the Supabase plan, the days kept and a note of the restore test. The date and your name are saved with it.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <label className="text-xs text-muted">Plan<TextInput className="mt-1" placeholder="Pro" value={plan.plan} onChange={(e) => setPlan({ ...plan, plan: e.target.value })} /></label>
          <label className="text-xs text-muted">Days kept<TextInput className="mt-1" type="number" value={plan.days} onChange={(e) => setPlan({ ...plan, days: e.target.value })} /></label>
          <label className="text-xs text-muted sm:col-span-2">Restore-test note<TextInput className="mt-1" value={plan.note} onChange={(e) => setPlan({ ...plan, note: e.target.value })} /></label>
        </div>
        <div className="flex items-center gap-3"><Button size="sm" disabled={!plan.plan.trim() || !plan.days || !plan.note.trim()} onClick={() => void saveBackup()}>Save confirmation</Button>{msg && <span className="text-xs text-muted">{msg}</span>}</div>
      </Card>

      <GoLiveActions code="RKS" onDone={run} />
    </div>
  )
}

/** The two go-live tools (dry run and real run). RKS types RKS; Kinetic (KR1, PM answer 8) types KL and runs them on Kinetic rows only (SQL 1262). */
export function GoLiveActions({ code, onDone }: { code: 'RKS' | 'KL'; onDone?: () => void }) {
  const [out, setOut] = useState<{ title: string; json: string } | null>(null)
  const [real, setReal] = useState<{ fn: 'clear_test_data' | 'reset_counters'; reason: string; code: string } | null>(null)
  const dry = async (fn: 'clear_test_data' | 'reset_counters') => {
    await assertActiveCompany()
    const { data, error } = await supabase.rpc(fn, { p_reason: null, p_code: null, p_dry_run: true })
    setOut({ title: fn === 'clear_test_data' ? 'Dry run: Clear test data (nothing was changed)' : 'Dry run: Reset counters (nothing was changed)', json: error ? error.message : plain(data) })
  }
  const doReal = async () => {
    if (!real) return
    await assertActiveCompany()
    const { data, error } = await supabase.rpc(real.fn, { p_reason: real.reason, p_code: real.code, p_dry_run: false })
    setOut({ title: real.fn === 'clear_test_data' ? 'Clear test data ran' : 'Reset counters ran', json: error ? error.message : JSON.stringify(data, null, 2) })
    if (!error) { setReal(null); onDone?.() }
  }
  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm font-semibold text-heading">Go-live actions</p>
      <p className="text-xs text-muted">Both run once, only at go-live, and only once the owner agrees. Reset counters refuses while real bookings or invoices exist. The dry run shows what would happen and changes nothing. Test rows are copied to the test_archive schema before they are removed from the live tables. This company only.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => void dry('clear_test_data')}>Dry run: Clear test data</Button>
        <Button size="sm" variant="secondary" onClick={() => void dry('reset_counters')}>Dry run: Reset counters</Button>
        <Button size="sm" variant="ghost" onClick={() => setReal({ fn: 'clear_test_data', reason: '', code: '' })}>Clear test data…</Button>
        <Button size="sm" variant="ghost" onClick={() => setReal({ fn: 'reset_counters', reason: '', code: '' })}>Reset counters…</Button>
      </div>
      {real && (
        <div className="space-y-2 rounded-btn border border-er p-3">
          <p className="text-xs font-semibold text-er">{real.fn === 'clear_test_data' ? 'Clear test data' : 'Reset counters'}: this runs once and cannot be repeated.</p>
          <TextInput placeholder="Reason (required)" value={real.reason} onChange={(e) => setReal({ ...real, reason: e.target.value })} />
          <TextInput placeholder={`Type the company code ${code} to confirm`} value={real.code} onChange={(e) => setReal({ ...real, code: e.target.value })} />
          <div className="flex gap-2"><Button size="sm" disabled={!real.reason.trim() || real.code.trim().toUpperCase() !== code} onClick={() => void doReal()}>Run now</Button><Button size="sm" variant="ghost" onClick={() => setReal(null)}>Cancel</Button></div>
        </div>
      )}
      {out && <div><p className="text-xs font-semibold text-heading">{out.title}</p><pre className="mt-1 max-h-72 overflow-auto rounded-btn bg-surface-2 p-3 text-xs">{out.json}</pre></div>}
    </Card>
  )
}
