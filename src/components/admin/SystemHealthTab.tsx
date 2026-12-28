import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge, type BadgeTone } from '../ui/Badge'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

interface Job { name: string; label: string; kind: 'job' | 'function'; schedule: string | null; last_run: string | null; last_ok: string | null; error: string | null; state: 'ok' | 'failing' | 'stale' | 'off'; since: string | null }
interface Failure { name: string; label: string; at: string; ms: number | null; error: string | null }
interface Health { checked_at: string | null; mail: { sent_at: string | null; note: string | null } | null; jobs: Job[]; failures: Failure[] }

const STATE: Record<Job['state'], { word: string; tone: BadgeTone }> = {
  ok: { word: 'Works', tone: 'success' }, failing: { word: 'Failing', tone: 'danger' }, stale: { word: 'Standing still', tone: 'warn' }, off: { word: 'Switched off', tone: 'neutral' },
}
const length = (ms: number | null) => (ms === null ? '' : ms < 1000 ? 'under 1 s' : `${Math.round(ms / 1000)} s`)

/** kr/026: how the timed jobs and server functions are doing. Admin only (the database checks it too, and gives each company only its own). */
export function SystemHealthTab() {
  const [h, setH] = useState<Health | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(true)
  const load = useCallback(async () => {
    setBusy(true)
    const { data, error } = await supabase.rpc('system_health')
    setBusy(false)
    if (error) { setErr(error.message); return }
    setErr(''); setH(data as Health)
  }, [])
  useEffect(() => { void load() }, [load])

  const bad = h?.jobs.filter((j) => j.state === 'failing' || j.state === 'stale') ?? []
  const rest = h?.jobs.filter((j) => !bad.includes(j)) ?? []
  const old = !!h?.checked_at && Date.now() - Date.parse(h.checked_at) > 30 * 60_000
  const th = 'px-3 py-2 font-medium'
  return (
    <div className="space-y-4" data-testid="system-health">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-[15px] font-semibold">{!h ? 'System health' : old ? 'The health check itself has stopped' : bad.length === 0 ? 'Everything runs' : bad.length === 1 ? '1 job needs a look' : `${bad.length} jobs need a look`}</h3>
            <p className="mt-1 max-w-2xl text-xs text-muted">The jobs the ERP does by itself: reminders, Zoho, BL checks, phone alerts and mails. {h?.checked_at ? `Checked ${fmtDateTime(h.checked_at)}, every 5 minutes.` : ''}</p>
            {h?.mail?.note && <p className="mt-1 max-w-2xl text-xs text-muted">No mail went out about this: {h.mail.note}</p>}
          </div>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void load()}>{busy ? 'Loading' : 'Refresh'}</Button>
        </div>
        {err && <p role="alert" className="mt-3 text-sm text-danger">{err}</p>}
        {bad.length > 0 && (
          <ul className="mt-3 divide-y divide-line">
            {bad.map((j) => (
              <li key={j.name} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5 text-sm">
                <Badge tone={STATE[j.state].tone} label={STATE[j.state].word} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-heading">{j.label}</span>
                  {j.error && <span className="block break-words text-body">{j.error}</span>}
                  <span className="block text-xs text-muted">Since {j.since ? fmtDateTime(j.since) : 'just now'} · last good run {j.last_ok ? fmtDateTime(j.last_ok) : 'none yet'}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {h && (
        <Card className="space-y-3 p-5">
          <h3 className="text-[15px] font-semibold">Failures in the last 24 hours</h3>
          {h.failures.length === 0 ? <p className="text-sm text-muted">None.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className={th}>When</th><th className={th}>Job</th><th className={th}>Took</th><th className={th}>What</th></tr></thead>
                <tbody>
                  {h.failures.map((f) => (
                    <tr key={`${f.name}${f.at}`} className="border-b border-line align-top last:border-0">
                      <td className="whitespace-nowrap px-3 py-2 text-xs">{fmtDateTime(f.at)}</td>
                      <td className="px-3 py-2 text-xs">{f.label}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-xs">{length(f.ms)}</td>
                      <td className="min-w-[240px] max-w-md break-words px-3 py-2 text-xs text-body">{f.error ?? 'No reason given'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {h && (
        <Card className="space-y-3 p-5">
          <h3 className="text-[15px] font-semibold">All jobs</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className={th}>Job</th><th className={th}>State</th><th className={th}>Last run</th><th className={th}>Last good run</th></tr></thead>
              <tbody>
                {[...bad, ...rest].map((j) => (
                  <tr key={j.name} className="border-b border-line last:border-0">
                    <td className="px-3 py-2 text-xs">{j.label}</td>
                    <td className="whitespace-nowrap px-3 py-2"><Badge tone={STATE[j.state].tone} label={STATE[j.state].word} /></td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs">{j.last_run ? fmtDateTime(j.last_run) : 'Not yet'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-xs">{j.last_ok ? fmtDateTime(j.last_ok) : 'Not yet'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}
