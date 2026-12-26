import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDateTime } from '../../lib/dates'

type Report = { id: string; user_id: string; page: string; note: string; screenshot_path: string | null; browser: string | null; status: 'open' | 'done'; created_at: string }

/**
 * Settings > Problem reports (RKS, Admin). Every "Report a problem" sent from the profile menu, newest first, with who sent it,
 * the page, the note and the screenshot. Until SQL 1102 is applied the table is missing and the tab says so.
 */
export function ProblemReportsTab() {
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [rows, setRows] = useState<Report[] | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [missing, setMissing] = useState(false)
  const [show, setShow] = useBackState<'open' | 'all'>('problem-reports-tab.show', 'open')

  const load = useCallback(async () => {
    if (!tenantId) return
    let q = supabase.from('problem_reports').select('id,user_id,page,note,screenshot_path,browser,status,created_at').eq('tenant_id', tenantId).order('created_at', { ascending: false }).limit(200)
    if (show === 'open') q = q.eq('status', 'open')
    const { data, error } = await q
    if (error) { setMissing(/problem_reports|does not exist|schema cache/i.test(error.message)); setRows([]); return }
    const list = (data ?? []) as Report[]
    setRows(list)
    const ids = [...new Set(list.map((r) => r.user_id))]
    if (ids.length) {
      const { data: p } = await supabase.rpc('people_names', { p_ids: ids })
      setNames(Object.fromEntries(((p ?? []) as { id: string; name: string | null }[]).map((x) => [x.id, x.name || 'Someone'])))
    }
  }, [tenantId, show])
  useEffect(() => { void load() }, [load])

  const openShot = async (path: string) => {
    const { data } = await supabase.storage.from('problem-reports').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener')
  }
  const setStatus = async (id: string, status: 'open' | 'done') => {
    const me = useAuthStore.getState().session?.user.id ?? null
    await supabase.from('problem_reports').update({ status, done_at: status === 'done' ? new Date().toISOString() : null, done_by: status === 'done' ? me : null }).eq('id', id)
    await load()
  }

  if (missing) return <Card className="p-6 text-center text-fs-body text-text-muted">Problem reports show here once the database update for them (SQL 1102) is applied.</Card>
  return (
    <Card className="p-4" data-testid="problem-reports">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="text-fs-section font-semibold text-text">Problem reports</h2>
        <span className="flex-1" />
        <select value={show} onChange={(e) => setShow(e.target.value as 'open' | 'all')} className="rounded-input border border-border bg-surface px-2 py-1 text-xs">
          <option value="open">Open</option>
          <option value="all">All</option>
        </select>
      </div>
      <p className="mb-3 text-fs-caption text-text-muted">Sent from "Report a problem" in the profile menu. Each one keeps the page it was sent from and a screenshot when one was taken.</p>
      {rows === null ? <p className="text-fs-body text-text-muted">Loading…</p> : rows.length === 0 ? <p className="text-fs-body text-text-muted">{show === 'open' ? 'No open reports.' : 'No reports yet.'}</p> : (
        <ul className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.id} className="py-3">
              <div className="flex flex-wrap items-baseline gap-2 text-fs-caption text-text-muted">
                <span className="font-semibold text-text">{names[r.user_id] ?? 'Someone'}</span>
                <span>{fmtDateTime(r.created_at)}</span>
                <Link to={r.page || '/home'} className="text-accent hover:underline">{r.page || '/'}</Link>
                {r.status === 'done' && <span className="rounded-full bg-surface-head px-2 py-0.5">Done</span>}
              </div>
              {r.note && <p className="mt-1 whitespace-pre-wrap text-fs-body text-text">{r.note}</p>}
              <div className="mt-1.5 flex flex-wrap gap-3 text-xs">
                {r.screenshot_path && <button type="button" className="text-accent hover:underline" onClick={() => void openShot(r.screenshot_path!)}>Open screenshot</button>}
                {r.status === 'open'
                  ? <button type="button" className="text-text-muted hover:text-text" onClick={() => void setStatus(r.id, 'done')}>Mark done</button>
                  : <button type="button" className="text-text-muted hover:text-text" onClick={() => void setStatus(r.id, 'open')}>Reopen</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
