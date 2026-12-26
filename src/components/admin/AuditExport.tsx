import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '../ui/Button'
import { historyWho } from '../../lib/historyWho'
import { supabase } from '../../lib/supabaseClient'
import { downloadCsv } from '../../lib/csv'
import { fmtDateTime } from '../../lib/dates'
import { DateBox } from '../ui/DateInput'

interface P {
  id: string
  name: string | null
  email: string | null
}
interface A {
  changed_at: string
  table_name: string
  record_id: string | null
  action: string
  actor_id: string | null
  actor_role: string | null
  actor_tenant_id: string | null
  old_data: unknown
  new_data: Record<string, unknown> | null
  device: string | null
}

/**
 * Audit export for the Admin (REQ-025): every audit row of the active company
 * in a date range, optionally for one person, as a CSV. The company is the one
 * the person is working in (the database only returns that company's rows).
 * Nothing is deleted or archived here; retention stays unlimited until a period
 * is given.
 */
export function AuditExport() {
  const [people, setPeople] = useState<P[]>([])
  const [from, setFrom] = useState(new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10))
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10))
  const [companies, setCompanies] = useState<Map<string, string>>(new Map())
  const [who, setWho] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    void (async () => {
      const { data } = await supabase.from('profiles').select('id, name, email').order('name')
      const { data: team } = await supabase.rpc('access_people') // also people whose home company is another one
      const all = new Map(((data as P[]) ?? []).map((p) => [p.id, p]))
      for (const p of (team as { user_id: string; name: string | null; email: string | null }[] | null) ?? []) all.set(p.user_id, { id: p.user_id, name: p.name, email: p.email } as P)
      setPeople([...all.values()].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')))
      const { data: t } = await supabase.from('tenants').select('id, name')
      setCompanies(new Map(((t as { id: string; name: string }[]) ?? []).map((x) => [x.id, x.name])))
    })()
  }, [])

  const run = async () => {
    setBusy(true)
    setMsg('')
    const names = new Map(people.map((p) => [p.id, `${p.name ?? ''} <${p.email ?? ''}>`]))
    const rows: A[] = []
    for (let start = 0; ; start += 1000) {
      let q = supabase
        .from('audit_log')
        .select('changed_at, table_name, record_id, action, actor_id, actor_role, actor_tenant_id, old_data, new_data, device')
        .gte('changed_at', `${from}T00:00:00+05:30`)
        .lte('changed_at', `${to}T23:59:59+05:30`)
        .order('changed_at', { ascending: true })
        .range(start, start + 999)
      if (who) q = q.eq('actor_id', who)
      const { data, error } = await q
      if (error) {
        setBusy(false)
        return setMsg(error.message)
      }
      const chunk = (data as A[]) ?? []
      rows.push(...chunk)
      if (chunk.length < 1000) break
    }
    setBusy(false)
    if (rows.length === 0) return setMsg('No audit rows in that range.')
    downloadCsv(
      `audit-${from}-to-${to}`,
      rows.map((r) => ({
        When: fmtDateTime(r.changed_at),
        Company: r.actor_tenant_id ? (companies.get(r.actor_tenant_id) ?? r.actor_tenant_id) : '',
        Who: historyWho(r, r.actor_id ? (names.get(r.actor_id) ?? r.actor_id) : undefined),
        Device: r.device ?? '',
        Role: r.actor_role ?? '',
        Action: r.action,
        Table: r.table_name,
        Record: r.record_id ?? '',
        Before: r.old_data ? JSON.stringify(r.old_data) : '',
        After: r.new_data ? JSON.stringify(r.new_data) : '',
      })),
    )
    setMsg(`${rows.length} rows exported.`)
  }

  const cls = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none'
  return (
    <div className="flex flex-wrap items-end gap-2 border-b border-line pb-3">
      <label className="text-[11px] text-muted">From<DateBox value={from} onChange={(e) => setFrom(e.target.value)} className={`${cls} ml-1`} /></label>
      <label className="text-[11px] text-muted">To<DateBox value={to} onChange={(e) => setTo(e.target.value)} className={`${cls} ml-1`} /></label>
      <select value={who} onChange={(e) => setWho(e.target.value)} className={cls}>
        <option value="">Everyone</option>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.email}</option>)}
      </select>
      <Button size="sm" variant="secondary" disabled={busy} className="disabled:opacity-50" onClick={() => void run()}>
        <Download size={13} /> {busy ? 'Exporting…' : 'Export audit CSV'}
      </Button>
      {msg && <span className="text-xs text-muted">{msg}</span>}
    </div>
  )
}
