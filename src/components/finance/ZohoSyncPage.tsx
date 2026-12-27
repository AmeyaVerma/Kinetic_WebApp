import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plug } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { invokeZohoPush, readZohoQueue } from './zohoPush'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { SkeletonRows } from '../ui/Skeleton'
import { fmtDateTime } from '../../lib/dates'
import { useAuthStore } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { useRksLook } from '../../lib/company'
import { zohoFunctionError } from '../../lib/zohoErrors'
import { amountIn, LockPage, thCls, useIsAdmin } from './shared'

/**
 * Screen 19, Zoho sync: invoice drafts pushed to Zoho Books. Admin only (Accounts when ticked).
 * Status: Failed (a push was refused, reason kept), Waiting (a created Tax Invoice not pushed yet), Queued (a push started in the last ten minutes, or Zoho does not answer and it goes by itself later), Synced.
 * Push all waiting and Retry failed call the same Zoho function as the button on each invoice; the server still decides who may push.
 */
interface Row { id: string; invoice_no: string | null; erp_ref: string | null; doc_kind: string; status: string; party_name: string | null; currency: string; grand_total: number | null; ff_shipment_id: string | null; zoho_invoice_id: string | null; zoho_invoice_number: string | null; zoho_push_attempt: string | null; zoho_last_error?: string | null; zoho_last_error_at?: string | null; locked_at: string | null; zoho_exception_at: string | null; is_test: boolean }
type Sync = 'Failed' | 'Waiting' | 'Queued' | 'Synced'
const TONE: Record<Sync, 'hold' | 'customs' | 'transit' | 'delivered'> = { Failed: 'hold', Waiting: 'customs', Queued: 'transit', Synced: 'delivered' }

const syncIn = (r: Row, waiting: Set<string>): Sync => {
  if (r.zoho_invoice_id) return 'Synced'
  if (waiting.has(r.id)) return 'Queued'
  if (r.zoho_last_error) return 'Failed'
  if (r.zoho_push_attempt && Date.now() - new Date(r.zoho_push_attempt).getTime() < 10 * 60000) return 'Queued'
  return 'Waiting'
}

export function ZohoSyncPage() {
  const admin = useIsAdmin()
  const access = useAccess()
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const rks = useRksLook()
  const allowed = admin || access.can('acc.zoho.use')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [org, setOrg] = useState<{ connected: boolean; org_name: string | null; last_check_at: string | null } | null>(null)
  const [filter, setFilter] = useBackState<'All' | Sync>('zoho-sync-page.filter', 'All')
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [queue, setQueue] = useState<{ waiting: Set<string>; since: string | null }>({ waiting: new Set(), since: null })
  const syncOf = useCallback((r: Row) => syncIn(r, queue.waiting), [queue])
  const [ships, setShips] = useState<Map<string, string>>(new Map())

  const load = useCallback(async () => {
    let q = supabase.from('invoices').select('*').eq('type', 'AR').is('deleted_at', null).order('invoice_date', { ascending: false }).limit(400)
    if (tenant) q = q.eq('tenant_id', tenant)
    const conn = Promise.resolve(supabase.from('zoho_connections').select('connected, org_name, last_check_at').maybeSingle())
    const wait = readZohoQueue(tenant)
    const { data } = await q
    setQueue(await wait)
    const list = ((data as unknown as Row[]) ?? []).filter((r) => !r.is_test && !['Cancelled', 'Void'].includes(r.status) && (r.zoho_invoice_id || r.locked_at || r.zoho_exception_at || r.zoho_last_error))
    setRows(list)
    const ids = [...new Set(list.map((r) => r.ff_shipment_id).filter(Boolean))] as string[]
    if (ids.length) {
      const { data: s } = await supabase.from('ff_shipments').select('id, ref').in('id', ids)
      setShips(new Map(((s as { id: string; ref: string }[]) ?? []).map((x) => [x.id, x.ref])))
    }
    const { data: c } = await conn
    setOrg((c as typeof org) ?? { connected: false, org_name: null, last_check_at: null })
  }, [tenant])
  useEffect(() => { if (allowed) void load() }, [load, allowed])

  const push = async (r: Row): Promise<boolean | 'queued'> => {
    const { data, error } = await invokeZohoPush(r.id)
    let text = ''
    if (error) {
      text = await zohoFunctionError(error)
    } else if ((data as { error?: string } | null)?.error) text = String((data as { error: string }).error)
    await supabase.rpc('zoho_note_failure', { p_id: r.id, p_error: text }) // clears the reason on success
    return data?.queued ? 'queued' : !text
  }
  const run = async (which: 'Waiting' | 'Failed') => {
    const todo = (rows ?? []).filter((r) => syncOf(r) === which)
    if (todo.length === 0) { setMsg(`Nothing is ${which.toLowerCase()}.`); return }
    setBusy(which); setMsg('')
    let ok = 0
    for (const r of todo) if ((await push(r)) === true) ok++
    setBusy('')
    setMsg(`${ok} of ${todo.length} pushed.${ok < todo.length ? ' The rest show their reason.' : ''}`)
    await load()
  }
  const retry = async (r: Row) => { setBusy(r.id); setMsg(''); const ok = await push(r); setBusy(''); setMsg(ok === 'queued' ? 'Zoho is not answering. It goes by itself when Zoho is back.' : ok ? `${r.erp_ref ?? r.invoice_no} pushed.` : ''); await load() }

  const counts = useMemo(() => { const c: Record<Sync, number> = { Failed: 0, Waiting: 0, Queued: 0, Synced: 0 }; for (const r of rows ?? []) c[syncOf(r)]++; return c }, [rows, syncOf])
  if (!allowed) return <LockPage title="Zoho sync" what="Zoho sync" />
  if (!rows) return <SkeletonRows rows={6} cols={6} />
  const shown = rows.filter((r) => filter === 'All' || syncOf(r) === filter)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-surface px-4 py-3">
        <Plug size={18} className="text-acc" />
        <div className="min-w-0">
          {/* #100: a loader while the connection is read, never a "not connected" flash */}
          {org === null ? (
            <p className="flex items-center gap-2 text-[13px] text-text-muted"><span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-border border-t-acc" aria-hidden="true" />Checking the Zoho connection…</p>
          ) : <>
            <p className="text-[13px] font-semibold text-text">{org.connected ? `Connected to ${org.org_name ?? 'Zoho Books'}` : 'Zoho Books is not connected'}</p>
            <p className="text-[12px] text-text-muted">{org.last_check_at ? `Last check ${fmtDateTime(org.last_check_at)}` : admin
              ? <>Connect it in <Link className="text-link hover:underline" to={rks ? '/settings?tab=zoho' : '/settings?tab=integrations'}>{rks ? 'Settings, Zoho Books' : 'Settings, Integrations'}</Link>.</>
              : 'An Admin connects it in Settings.'}</p>
          </>}
        </div>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="secondary" disabled={!!busy || counts.Failed === 0} className="disabled:opacity-50" onClick={() => void run('Failed')}>{busy === 'Failed' ? 'Retrying…' : `Retry failed (${counts.Failed})`}</Button>
          <Button size="sm" disabled={!!busy || counts.Waiting === 0} className="disabled:opacity-50" onClick={() => void run('Waiting')}>{busy === 'Waiting' ? 'Pushing…' : `Push all waiting (${counts.Waiting})`}</Button>
        </div>
      </div>
      {queue.since && <p role="status" className="rounded-card border border-border bg-surface px-4 py-2 text-[12px] font-medium text-warning">Zoho is not answering since {fmtDateTime(queue.since)}.{queue.waiting.size ? ` ${queue.waiting.size} waiting; they go by themselves when Zoho is back.` : ''}</p>}
      {msg && <p className="text-[12px] text-text">{msg}</p>}

      <div className="flex gap-1">
        {(['All', 'Failed', 'Waiting', 'Queued', 'Synced'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} className={`rounded px-2.5 py-1 text-[12px] font-medium ${filter === f ? 'bg-accent-tint text-accent' : 'text-text-muted hover:bg-accent-tint'}`}>{f}{f !== 'All' ? ` ${counts[f]}` : ''}</button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-card border border-border bg-surface">
        <table className="w-full text-[12px]">
          <thead><tr className="bg-surface-head"><th className={thCls}>Invoice</th><th className={thCls}>Booking</th><th className={thCls}>Customer</th><th className={thCls}>Currency</th><th className={`${thCls} text-right`}>Amount</th><th className={thCls}>Status</th><th className={thCls}>Detail</th><th className={thCls}>Last try</th><th className={thCls} /></tr></thead>
          <tbody>
            {shown.map((r) => {
              const s = syncOf(r)
              return (
                <tr key={r.id} className="h-11 border-t border-border">
                  <td className="px-3 font-mono text-text">{r.erp_ref ?? r.invoice_no ?? '—'}</td>
                  <td className="px-3 font-mono">{r.ff_shipment_id && ships.get(r.ff_shipment_id) ? <Link className="text-link hover:underline" to={`/freight/${r.ff_shipment_id}?tab=invoicing`}>{ships.get(r.ff_shipment_id)}</Link> : '—'}</td>
                  <td className="px-3 text-text-2">{r.party_name ?? '—'}</td>
                  <td className="px-3 text-text-2">{r.currency}</td>
                  <td className="px-3 text-right font-mono text-text">{amountIn(r.currency, r.grand_total)}</td>
                  <td className="px-3"><Chip variant={TONE[s]}>{s}</Chip></td>
                  <td className="max-w-[18rem] px-3 text-text-2">{s === 'Failed' ? r.zoho_last_error : s === 'Synced' ? `Zoho ${r.zoho_invoice_number ?? ''}` : s === 'Waiting' ? 'Created, not pushed yet' : queue.waiting.has(r.id) ? 'Goes by itself when Zoho is back' : 'Push in progress'}</td>
                  <td className="px-3 text-text-muted">{r.zoho_last_error_at ?? r.zoho_push_attempt ? fmtDateTime((r.zoho_last_error_at ?? r.zoho_push_attempt) as string) : '—'}</td>
                  <td className="px-3 text-right">{(s === 'Failed' || s === 'Waiting') && <Button size="sm" variant="secondary" disabled={busy === r.id} onClick={() => void retry(r)}>{s === 'Failed' ? 'Retry' : 'Push'}</Button>}</td>
                </tr>
              )
            })}
            {shown.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-text-muted">Nothing here.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
