import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Tabs } from '../../components/ui/Tabs'
import { LockPage } from '../../components/finance/shared'
import { useAccess } from '../../lib/access'
import { supabase } from '../../lib/supabaseClient'
import { readAll } from '../../lib/readAll'
import { useCurrentUser } from '../../store/useAuthStore'
import { logExport } from '../../lib/exportLog'
import { ReadinessTab } from '../../components/admin/ReadinessTab'
import { KineticReadinessTab } from '../../components/admin/KineticReadinessTab'
import { RestrictedLanesTab } from '../../components/admin/RestrictedLanesTab'
import { useCompanyKind, useRksLook, useTicksOn } from '../../lib/company'
import { DangerZone } from '../../components/ui/DangerZone'
import { fmtDate } from '../../lib/dates'
import { slotLabel, type SlotKey } from '../../lib/ffDocs'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'

/**
 * Admin only: the Bin, financial year close, the monthly export and the email jobs.
 * Every rule here is enforced by the database; this page only calls the functions.
 */
/** "2025-04-01" -> "2025-26" */
/** The last six financial years, newest first, as their 1 April start dates. */
const fyOptions = () => { const d = new Date(); const cur = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return Array.from({ length: 6 }, (_, i) => `${cur - i}-04-01`) }
const fyLabel = (start: string) => { const y = Number(start.slice(0, 4)); return Number.isFinite(y) ? `${y}-${String((y + 1) % 100).padStart(2, '0')}` : start }
export function SafetyPage({ embedded = false }: { embedded?: boolean } = {}) {
  const user = useCurrentUser()
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const inTab = useInTab()
  const [tab, setTab] = useUrlParam(embedded || inTab ? 'sub' : 'tab', embedded ? 'bin' : 'readiness') // Settings shows this page embedded, owns ?tab= itself and opens it on the Bin
  const isRks = useRksLook() // P0: Kinetic shares the RKS Bin and year close
  const kind = useCompanyKind() // KR1: readiness_checks is RKS's own list; Kinetic keeps its own checks plus its own go-live tools (code KL)
  const ticks = useTicksOn()
  const access = useAccess()
  // A8: at RKS each tab opens by its own key (Admin holds them all); Kinetic stays Admin only.
  const allowed = (k: string) => (ticks ? access.can(k) : String(user?.role) === 'admin')
  const first = [['readiness', 'settings.safety_readiness.view'], ['bin', 'settings.safety_bin.view'], ['close', 'settings.safety_close.view'], ['export', 'settings.safety_export.view'], ['email', 'settings.safety_email.view']].find(([, k]) => allowed(k))?.[0]
  useEffect(() => {
    if (ticks && access.loaded && first && !allowed({ readiness: 'settings.safety_readiness.view', bin: 'settings.safety_bin.view', close: 'settings.safety_close.view', export: 'settings.safety_export.view', email: 'settings.safety_email.view' }[tab] ?? '')) setTab(first)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticks, access.loaded, first, tab])
  if (ticks ? access.loaded && !first : String(user?.role) !== 'admin') return isRks ? <LockPage title="Bin and year close" what="The Bin and year close" /> : <Navigate to="/home" replace />
  if (ticks && !access.loaded) return null
  return (
    <div className="space-y-5">
      {embedded
        ? <p className="text-fs-body text-text-muted">Restore deleted records, close a financial year and save the monthly export. Nothing here emails a customer or an agent.</p>
        : <PageHeader title="Bin and year close" subtitle="Restore deleted records, close a financial year and save the monthly export. Nothing here emails a customer or an agent." />}
      <Tabs tabs={[...(allowed('settings.safety_readiness.view') ? [{ key: 'readiness', label: 'Readiness' }] : []), ...(allowed('settings.safety_bin.view') ? [{ key: 'bin', label: 'Bin' }] : []), ...(allowed('settings.safety_close.view') ? [{ key: 'close', label: 'Year close' }] : []), ...(allowed('settings.safety_export.view') ? [{ key: 'export', label: 'Monthly export' }] : []), ...(allowed('settings.safety_email.view') ? [{ key: 'email', label: 'Emails' }] : []), ...(isRks ? [] : [{ key: 'lanes', label: 'Restricted lanes' }])]} active={tab} onChange={setTab} />
      {tab === 'readiness' && allowed('settings.safety_readiness.view') && (kind === 'rks' ? <ReadinessTab /> : <KineticReadinessTab />)}
      {tab === 'bin' && allowed('settings.safety_bin.view') && <BinTab />}
      {tab === 'close' && allowed('settings.safety_close.view') && <CloseTab />}
      {tab === 'export' && allowed('settings.safety_export.view') && <ExportTab />}
      {tab === 'email' && allowed('settings.safety_email.view') && <EmailTab />}
      {tab === 'lanes' && !isRks && <RestrictedLanesTab />}
    </div>
  )
}

/* ── Bin ───────────────────────────────────────────── */
interface BinRow { kind: string; id: string; label: string; detail: string; deleted_at: string; deleted_reason: string | null; /** From 0871; older databases leave it out. */ deleted_by_name?: string | null }
const KIND: Record<string, string> = { booking: 'Booking', invoice: 'Invoice', document: 'Document' }

function BinTab() {
  const rksBin = useRksLook()
  const daysLeft = (iso: string) => Math.max(0, 90 - Math.floor((Date.now() - new Date(iso).getTime()) / 86400000))
  const [rows, setRows] = useState<BinRow[] | null>(null)
  const [msg, setMsg] = useState('')
  const [purgeKey, setPurgeKey] = useState('')
  const [reason, setReason] = useState('')
  const purging = rows?.find((r) => r.kind + ':' + r.id === purgeKey) ?? null
  // #97 (RKS): deleted invoices live in one place only, Invoicing > Deleted; the Bin keeps bookings and documents
  const load = useCallback(async () => { const { data } = await supabase.rpc('bin_list'); setRows(((data as BinRow[]) ?? []).filter((r) => !(rksBin && r.kind === 'invoice'))) }, [rksBin])
  useEffect(() => { void load() }, [load])
  const restore = async (r: BinRow) => {
    const { error } = await supabase.rpc('bin_restore', { p_kind: r.kind, p_id: r.id })
    setMsg(error ? error.message : `${r.label} restored.`); await load()
  }
  const purge = async () => {
    if (!purging) return
    const { error } = await supabase.rpc('bin_purge', { p_kind: purging.kind, p_id: purging.id, p_reason: reason })
    setMsg(error ? error.message : `${purging.label} removed for good.`)
    if (!error) { setPurgeKey(''); setReason('') }
    await load()
  }
  return (
    <Card className="p-4">
      <p className="text-xs text-muted">{rksBin ? <>Deleted bookings and documents stay here for 90 days and can be restored. Nothing is removed for good by hand. Deleted invoices are on <Link to="/accounts?tab=deleted" className="text-link hover:underline">Invoicing, Deleted</Link>.</> : 'A deleted booking, invoice or document waits here. Restore it any time. Removing it for good is possible only from here, with a reason, and is written to the audit trail.'}</p>
      {msg && <p className="mt-2 rounded-btn bg-surface-head px-3 py-2 text-xs text-text">{msg}</p>}
      {rows === null ? <p className="mt-3 text-xs text-muted">Loading...</p> : rows.length === 0 ? <p className="mt-3 text-sm text-muted">The Bin is empty.</p> : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[46rem] text-left text-xs">
            <thead><tr className="border-b border-border text-muted"><th className="py-1.5 pr-3">Type</th><th className="pr-3">Record</th><th className="pr-3">Detail</th><th className="pr-3">Deleted on</th><th className="pr-3">Deleted by</th><th className="pr-3">Reason</th>{rksBin && <th className="pr-3">Days left</th>}<th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.kind + r.id} className="border-b border-border last:border-0">
                  <td className="py-2 pr-3">{KIND[r.kind] ?? r.kind}</td><td className="pr-3 font-mono font-semibold text-text">{r.label}</td><td className="pr-3">{r.kind === 'document' ? slotLabel(r.detail as SlotKey) : r.detail}</td>
                  <td className="pr-3">{fmtDate(r.deleted_at)}</td><td className="pr-3">{r.deleted_by_name || '—'}</td><td className="pr-3">{r.deleted_reason ?? '—'}</td>
                  {rksBin && <td className="pr-3 font-mono">{daysLeft(r.deleted_at)}</td>}
                  <td className="whitespace-nowrap text-right"><Button size="sm" variant="secondary" onClick={() => void restore(r)}>Restore</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!rksBin && rows && rows.length > 0 && (
        <div className="mt-4">
          <DangerZone testId="bin-remove-for-good" title="Remove a record for good" actionLabel="Remove for good"
            note="The record and its files are deleted and cannot be restored. A reason is required and goes to the audit trail."
            confirmText={purging ? purging.label : ''} disabled={!purging || !reason.trim()} why="Choose a record and give a reason first" onConfirm={purge}>
            <label className="text-[11px] font-semibold text-muted">Record
              <select value={purgeKey} onChange={(e) => setPurgeKey(e.target.value)} className="mt-0.5 block rounded-input border border-border bg-surface px-2 py-1.5 text-xs text-text">
                <option value="">Choose a record</option>
                {rows.map((r) => <option key={r.kind + r.id} value={r.kind + ':' + r.id}>{KIND[r.kind] ?? r.kind} {r.label}</option>)}
              </select>
            </label>
            <label className="min-w-[14rem] flex-1 text-[11px] font-semibold text-muted">Reason
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it must go for good" className="mt-0.5 block w-full rounded-input border border-border bg-surface px-2 py-1.5 text-xs text-text" />
            </label>
          </DangerZone>
        </div>
      )}
    </Card>
  )
}

/* ── Financial year close ──────────────────────────── */
interface Period { id: string; kind: 'month' | 'year'; period_start: string; period_end: string; status: string; closed_by: string | null; reopened_by: string | null; reopen_reason: string | null }

function CloseTab() {
  const [rows, setRows] = useState<Period[]>([])
  const [msg, setMsg] = useState('')
  const [fy, setFy] = useBackState('safety-page.fy', '')
  const [reopen, setReopen] = useState<Period | null>(null)
  const [reason, setReason] = useState('')
  const [carry, setCarry] = useState<{ id: string; period_close_id: string; invoice_ref: string | null; party_name: string | null; currency: string; amount: number; due_date: string | null }[]>([])
  const load = useCallback(async () => { void Promise.resolve(supabase.from('period_carry_forward').select('id, period_close_id, invoice_ref, party_name, currency, amount, due_date').order('due_date')).then(({ data: c }) => setCarry((c as typeof carry) ?? []), () => undefined); const { data } = await supabase.from('period_closes').select('*').order('period_start', { ascending: false }); setRows((data as Period[]) ?? []) }, [])
  useEffect(() => { void load() }, [load])
  // 7 Dec (Phase 31): a year closes only when every booking created in it is Closed or Cancelled. List the ones still open.
  const [openBookings, setOpenBookings] = useState<{ id: string; ref: string | null; customer_name: string | null; booked_on: string; workflow_status: string | null }[] | null>(null)
  useEffect(() => {
    if (!fy) { setOpenBookings(null); return }
    void supabase.rpc('year_open_bookings', { p_start: fy }).then(({ data, error }) => setOpenBookings(error ? null : ((data as typeof openBookings) ?? [])))
  }, [fy, rows])
  const close = async (kind: 'month' | 'year', start: string) => {
    if (!start) return
    const { error } = await supabase.rpc('close_period', { p_kind: kind, p_start: start })
    setMsg(error ? error.message : 'Closed.'); await load()
  }
  const doReopen = async () => {
    if (!reopen) return
    const { error } = await supabase.rpc('reopen_period', { p_id: reopen.id, p_reason: reason })
    setMsg(error ? error.message : 'Reopened. The reason is in the audit trail.')
    if (!error) { setReopen(null); setReason('') }
    await load()
  }
  return (
    <Card className="space-y-4 p-4">
      <p className="text-xs text-muted">A financial year runs from 1 April to 31 March. Once it is closed, no record dated inside it can be changed. To change one, reopen the year with a reason; the reason goes to the audit trail.</p>
      {msg && <p className="rounded-btn bg-surface-head px-3 py-2 text-xs text-text">{msg}</p>}
      <DangerZone testId="close-year" title="Close a financial year" actionLabel="Close year"
        note="Bookings, invoices, notes and give-backs dated inside the year are locked. Only a reopen with a reason unlocks them."
        confirmText={fy ? fyLabel(fy) : ''} disabled={!fy || !!openBookings?.length} why={openBookings?.length ? 'Close or cancel the open bookings first' : 'Choose the year first'} onConfirm={() => close('year', fy)}>
        <label className="text-[11px] font-semibold text-muted">Financial year
          <select value={fy} onChange={(e) => setFy(e.target.value)} className="mt-0.5 block rounded-input border border-border bg-surface px-2 py-1.5 text-xs text-text" data-testid="fy-select">
            <option value="">Choose a year</option>
            {fyOptions().map((start) => { const done = rows.some((r) => r.kind === 'year' && r.period_start === start && r.status === 'Closed'); return <option key={start} value={start} disabled={done}>{fyLabel(start)} (1 April {start.slice(0, 4)} to 31 March {Number(start.slice(0, 4)) + 1}){done ? ' · closed' : ''}</option> })}
          </select>
        </label>
      </DangerZone>
      {openBookings && openBookings.length > 0 && (
        <div className="rounded-btn border border-wa/50 bg-wa/10 px-3 py-2 text-xs" data-testid="year-open-bookings">
          <p className="font-semibold text-text">{openBookings.length} booking(s) of this year are not closed or cancelled yet. Close them first:</p>
          <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">{openBookings.map((b) => <li key={b.id}><Link className="font-mono text-link hover:underline" to={`/freight/${b.id}`}>{b.ref ?? '(no ref)'}</Link> <span className="text-muted">{b.customer_name ?? ''} · {b.booked_on}</span></li>)}</ul>
        </div>
      )}
      {openBookings && openBookings.length === 0 && fy && <p className="text-xs text-primary">Every booking of this year is closed or cancelled.</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-left text-xs">
          <thead><tr className="border-b border-border text-muted"><th className="py-1.5 pr-3">Period</th><th className="pr-3">Status</th><th className="pr-3">Closed by</th><th className="pr-3">Reopened</th><th /></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <td className="py-2 pr-3">{r.kind === 'year' ? `Year ${fyLabel(r.period_start)}` : 'Month'} ({fmtDate(r.period_start)} to {fmtDate(r.period_end)})</td>
                <td className={`pr-3 font-semibold ${r.status === 'Closed' ? 'text-warning' : 'text-muted'}`}>{r.status}</td>
                <td className="pr-3">{r.closed_by ?? '—'}</td><td className="pr-3">{r.reopened_by ? `${r.reopened_by}: ${r.reopen_reason}` : '—'}</td>
                <td className="text-right">{r.status === 'Closed' && <Button size="sm" variant="secondary" onClick={() => { setReopen(r); setReason('') }}>Reopen</Button>}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted">No period has been closed yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {carry.length > 0 && (
        <div className="border-t border-border pt-3" data-testid="carry-forward">
          <p className="mb-1 text-xs font-semibold text-text">Unpaid invoices carried into the next year ({carry.length})</p>
          <ul className="space-y-0.5 text-xs text-text-2">{carry.map((c) => <li key={c.id}>{c.invoice_ref ?? '—'} · {c.party_name ?? '—'} · {c.currency} {Number(c.amount).toLocaleString('en-IN')}{c.due_date ? ` · due ${fmtDate(c.due_date)}` : ''} <span className="text-muted">(from an earlier year)</span></li>)}</ul>
        </div>
      )}
      {reopen && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <span className="text-xs text-text">Reopen {reopen.kind === 'year' ? `year ${fyLabel(reopen.period_start)}` : `${fmtDate(reopen.period_start)} to ${fmtDate(reopen.period_end)}`}?</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" className="min-w-[14rem] flex-1 rounded-input border border-border bg-surface px-3 py-2 text-xs" />
          <Button size="sm" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void doReopen()}>Confirm reopen</Button>
          <Button size="sm" variant="ghost" onClick={() => setReopen(null)}>Cancel</Button>
        </div>
      )}
    </Card>
  )
}

/* ── Monthly export ────────────────────────────────── */
const monthName = (ym: string) => { const d = new Date(`${ym}-01T00:00:00`); return Number.isNaN(d.getTime()) ? ym : d.toLocaleString('en-GB', { month: 'long', year: 'numeric' }) }
const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return ''
  const cols = Object.keys(rows[0])
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n')
}

function ExportTab() {
  const [month, setMonth] = useBackState('safety-page.month', '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [past, setPast] = useState<{ id: string; month: string; file_path: string; row_count: number | null; made_by: string | null; made_at: string }[]>([])
  const load = useCallback(async () => { const { data } = await supabase.from('monthly_exports').select('*').order('made_at', { ascending: false }).limit(24); setPast((data as typeof past) ?? []) }, [])
  useEffect(() => { void load() }, [load])
  const run = async () => {
    if (!month) return
    setBusy(true); setMsg('')
    try {
      const start = `${month}-01`; const [y, m] = month.split('-').map(Number); const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10) // UTC, or in India the last day of the month was left out
      const [b, i, s] = await Promise.all([
        readAll((from, to) => supabase.rpc('ff_shipments_read').gte('created_at', start).lt('created_at', next).is('deleted_at', null).order('created_at').order('id').range(from, to))
          .then((r) => (r.error ? readAll((from, to) => supabase.from('ff_shipments').select('*').gte('created_at', start).lt('created_at', next).is('deleted_at', null).order('created_at').order('id').range(from, to)) : r)), // fallback until 0831 is applied
        readAll((from, to) => supabase.from('invoices').select('*').gte('invoice_date', start).lt('invoice_date', next).is('deleted_at', null).order('id').range(from, to)),
        supabase.from('soa_months').select('*').eq('month', start),
      ])
      const err = b.error ?? i.error ?? s.error
      if (err) throw new Error(err.message)
      const { data: tenant } = await supabase.rpc('auth_tenant_id')
      const folder = `${String(tenant)}/${month}`
      const files: [string, Record<string, unknown>[]][] = [['bookings.csv', (b.data ?? []) as never], ['invoices.csv', (i.data ?? []) as never], ['soa.csv', (s.data ?? []) as never]]
      let total = 0
      for (const [name, data] of files) {
        total += data.length
        const { error } = await supabase.storage.from('monthly-exports').upload(`${folder}/${name}`, new Blob([toCsv(data)], { type: 'text/csv' }), { upsert: true, contentType: 'text/csv' })
        if (error) throw new Error(error.message)
      }
      const { error } = await supabase.rpc('log_monthly_export', { p_month: start, p_path: folder, p_rows: total })
      if (error) throw new Error(error.message)
      logExport('csv', `Monthly export ${month}`, total)
      setMsg(`Saved the export for ${monthName(month)}: ${total} rows. Download it from the list below.`); await load()
    } catch (e) { setMsg(`The export could not be saved. ${e instanceof Error ? e.message : ''}`.trim()) }
    setBusy(false)
  }
  const download = async (path: string) => {
    for (const name of ['bookings.csv', 'invoices.csv', 'soa.csv']) {
      const { data } = await supabase.storage.from('monthly-exports').download(`${path}/${name}`)
      if (!data) continue
      const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = `${path.split('/').pop()}-${name}`; a.click(); URL.revokeObjectURL(a.href)
    }
  }
  return (
    <Card className="space-y-3 p-4">
      <p className="text-xs text-muted">Saves a copy of one month's bookings, invoices and statements of account as spreadsheet files (CSV) that only an Admin can open. Run it at the end of each month; it does not run by itself. Each saved month is listed below to download.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-[11px] font-semibold text-muted">Month to save<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="mt-0.5 block rounded-input border border-border bg-surface px-2 py-1.5 text-xs text-text" /></label>
        <Button size="sm" disabled={!month || busy} className="disabled:opacity-50" onClick={() => void run()}>{busy ? 'Saving...' : 'Save this month'}</Button>
      </div>
      {msg && <p className="rounded-btn bg-surface-head px-3 py-2 text-xs text-text">{msg}</p>}
      <ul className="divide-y divide-row-line text-xs">
        {past.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 py-2"><span className="font-semibold text-text">{monthName(p.month.slice(0, 7))}</span><span>{(p.row_count ?? 0).toLocaleString('en-IN')} rows</span><span className="text-muted">by {p.made_by ?? 'Admin'} on {fmtDate(p.made_at)}</span><Button size="sm" variant="ghost" onClick={() => void download(p.file_path)}>Download the 3 files</Button></li>)}
        {past.length === 0 && <li className="py-3 text-muted">No month has been saved yet.</li>}
      </ul>
    </Card>
  )
}

/* ── Email jobs: built, OFF ─────────────────────────── */
const SWITCHES: [string, string][] = [['alert_emails', 'Daily digest at 9:00 IST to staff'], ['overdue_emails', 'Overdue reminders at 1, 7 and 15 days to the internal Accounts address'], ['monthly_export_email', 'Monthly export email to Admin']]
function EmailTab() {
  return (
    <Card className="space-y-2 p-4">
      <p className="text-xs text-muted">These emails are ready but not switched on. They start once the company email sender is set up. Nothing is ever sent to a customer or an agent, and "Send reminder" only opens a draft.</p>
      <ul className="space-y-1.5 text-sm text-text">
        {SWITCHES.map(([k, l]) => <li key={k} className="flex items-center gap-2"><input type="checkbox" disabled checked={false} aria-label={l} /> {l} <span className="text-xs text-muted">Not switched on yet</span></li>)}
      </ul>
    </Card>
  )
}
