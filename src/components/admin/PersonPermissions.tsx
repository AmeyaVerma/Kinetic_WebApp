import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { forgetAccessCache } from '../../lib/access'
import { useRksLook, useFfKind } from '../../lib/company'
import { isProfitKey } from '../../lib/profitKeys'

interface Row { key: string; page: string; label: string; kind: 'view' | 'use'; requires: string | null; sort: number; granted: boolean; set_by: string | null; set_at: string | null }
interface Change { changed_at: string; actor: string; person: string; key: string; label: string | null; action: string; how: string | null }
interface Colleague { user_id: string; name: string; role: string }

/** A15: the six folding groups. Sensitive keys (rates, profit, bank match) are Admin only and never open on a tick. */
const GROUPS = ['Bookings and lifecycle', 'Parties and masters', 'Invoicing and SOA', 'Approvals I can give', 'Reports and Home cards', 'Finance', 'Sensitive (rates, profit, bank match)'] as const
const SENSITIVE = /(^|\.)(rates?|gp|profit|sell|buy|rebate|bank_match|bank)(\.|$)|profit|bank match|rebate/i
const GROUP_OF_PAGE: Record<string, (typeof GROUPS)[number]> = {
  'Booking (RKS)': GROUPS[0], 'Bookings (RKS)': GROUPS[0], Tracker: GROUPS[0], DSR: GROUPS[0], Detention: GROUPS[0], Everywhere: GROUPS[0],
  'Customers / Parties': GROUPS[1], Agents: GROUPS[1], Masters: GROUPS[1], 'Master Data': GROUPS[1],
  'Accounts / Invoicing': GROUPS[2], 'SOA (statements of account)': GROUPS[2],
  Approvals: GROUPS[3], Home: GROUPS[4], Reports: GROUPS[4], Settings: GROUPS[4],
}
/** Finance boxes (fin.*) are tickable by Admin, so they go in their own group before the Sensitive test would lock them. */
/* 1240 (Siddharth, 16 Dec: "no kind of profits or loss should be shown to staff"): every profit, margin, loss or rebate box is
   locked in the Sensitive group, Finance ones included. The database refuses them for staff too (public.profit_key). */
const groupOfRow = (r: { key: string; label: string; page: string }): (typeof GROUPS)[number] =>
  isProfitKey(r.key) ? GROUPS[6]
    : r.page === 'Finance' || r.key.startsWith('fin.') ? GROUPS[5]
    : SENSITIVE.test(r.key) || SENSITIVE.test(r.label) ? GROUPS[6] : GROUP_OF_PAGE[r.page] ?? GROUPS[0]
const stem = (k: string) => k.replace(/\.(view|use)$/, '')
const baseLabel = (l: string) => l.replace(/: (see|do)$/, '')

/**
 * A2 (Access plan): the fine-grained list for one staff member. Every page, tab and button has its own View and Use box; there are no group ticks.
 * Use needs View. Nothing here is enforced yet (A3 onwards switch the app over one area at a time), so ticking changes no one's real access today;
 * the boxes start as an exact copy of what each person could do on 8 Dec. Every change is written to the access log below. Admin only.
 */
export function PersonPermissions({ person, colleagues }: { person: { userId: string; name: string }; colleagues: Colleague[] }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [q, setQ] = useBackState('person-permissions.q', '')
  const [shut, setShut] = useState<Record<string, boolean>>({})
  const [log, setLog] = useState<Change[] | null>(null)
  const [showLog, setShowLog] = useBackState('person-permissions.showLog', false)
  const [copyFrom, setCopyFrom] = useState('')
  const rks = useRksLook()
  const rksCo = useFfKind() === 'rks' // KR5: RKS and Kinetic

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('person_grants', { p_user: person.userId })
    if (error) { setMsg({ ok: false, text: /could not find the function/i.test(error.message) ? 'The permission list is not switched on yet.' : error.message }); setRows([]); return }
    // RKS final (Finance): the Finance Agents tab is gone (Part D), so its box is no longer offered at RKS
    setRows(((data as Row[]) ?? []).filter((r) => !(rksCo && r.key.startsWith('fin.agents'))))
  }, [person.userId, rksCo])
  const loadLog = useCallback(async () => {
    const { data } = await supabase.rpc('access_changes', { p_user: person.userId, p_limit: 100 })
    setLog((data as Change[]) ?? [])
  }, [person.userId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (showLog) void loadLog() }, [showLog, loadLog])

  const tick = async (r: Row, on: boolean) => {
    const { error } = await supabase.rpc('set_grant', { p_user: person.userId, p_key: r.key, p_on: on })
    if (!error) forgetAccessCache() // the cached my_access() answer would be a minute old
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: `${baseLabel(r.label)} (${r.kind === 'view' ? 'View' : 'Use'}): ${on ? 'ticked' : 'unticked'} for ${person.name}.` })
    await load()
    if (showLog) await loadLog()
  }
  const copy = async () => {
    const from = colleagues.find((c) => c.user_id === copyFrom)
    if (!from) return
    if (!window.confirm(`Give ${person.name} exactly the same ticks as ${from.name}? Their current ticks are replaced. You can change any box afterwards.`)) return
    const { data, error } = await supabase.rpc('copy_grants', { p_from: copyFrom, p_to: person.userId })
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: `${person.name} now has ${data as number} ticks, copied from ${from.name}.` })
    setCopyFrom('')
    await load()
    if (showLog) await loadLog()
  }

  const groups = useMemo(() => {
    const s = q.trim().toLowerCase()
    const byGroup = new Map<string, Map<string, Map<string, { view?: Row; use?: Row; label: string }>>>()
    for (const r of rows ?? []) {
      if (s && !`${r.page} ${r.label} ${r.key}`.toLowerCase().includes(s)) continue
      const g = groupOfRow(r)
      const page = r.page === 'Master Data' ? 'Masters' : r.page // bug 11: one Masters section
      const pages = byGroup.get(g) ?? new Map()
      const pg = pages.get(page) ?? new Map()
      const st = stem(r.key)
      const it = pg.get(st) ?? { label: baseLabel(r.label) }
      if (r.kind === 'view') it.view = r; else it.use = r
      pg.set(st, it); pages.set(page, pg); byGroup.set(g, pages)
    }
    return GROUPS.filter((g) => byGroup.has(g)).map((g) => [g, [...(byGroup.get(g) as Map<string, Map<string, { view?: Row; use?: Row; label: string }>>).entries()]] as const)
  }, [rows, q])

  if (!rows) return <Loading />
  const granted = rows.filter((r) => r.granted).length
  const needLabel = (k: string | null) => (k ? baseLabel(rows.find((x) => x.key === k)?.label ?? k) : '')
  return (
    <Card className="overflow-hidden" data-testid="person-permissions">
      <div className="space-y-3 border-b border-line px-5 py-3">
        <div>
          <p className="text-sm font-semibold text-heading">Detailed access <span className="ml-1 text-xs font-normal text-muted">{granted} of {rows.length} ticked</span></p>
          <p className="text-xs text-muted">One View and one Use box for every page, tab and button. Use needs View; unticking a View also unticks the Uses that need it. What {person.name} can open today is still decided by the page ticks above; these boxes take over when Admin switches the new access model on. Every change is recorded below.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="rounded-input border border-line bg-surface px-3 py-1.5 text-sm" placeholder="Search a page or function" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="rounded-input border border-line bg-surface px-2 py-1.5 text-sm" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} aria-label="Copy access from">
            <option value="">Copy access from…</option>
            {colleagues.filter((c) => c.user_id !== person.userId && c.role !== 'admin' && c.role !== 'management').map((c) => <option key={c.user_id} value={c.user_id}>{c.name}</option>)}
          </select>
          <Button size="sm" variant="secondary" disabled={!copyFrom} onClick={() => void copy()}>Copy</Button>
          <Button size="sm" variant="ghost" onClick={() => setShowLog((v) => !v)}>{showLog ? 'Hide access log' : 'Access log'}</Button>
        </div>
        {msg && <p className={`text-xs ${msg.ok ? 'text-primary' : 'text-accent-coral'}`}>{msg.text}</p>}
      </div>

      {groups.map(([gname, pages]) => {
        const gShut = shut['g:' + gname] ?? !q.trim()
        const sens = gname.startsWith('Sensitive')
        const gTick = pages.reduce((a, [, items]) => a + [...items.values()].reduce((b, it) => b + (it.view?.granted ? 1 : 0) + (it.use?.granted ? 1 : 0), 0), 0)
        const gTot = pages.reduce((a, [, items]) => a + [...items.values()].reduce((b, it) => b + (it.view ? 1 : 0) + (it.use ? 1 : 0), 0), 0)
        return (
        <div key={gname} className="border-b border-line last:border-0">
          <button className="flex w-full items-center justify-between bg-surface-2/60 px-5 py-3 text-left hover:bg-surface-2" onClick={() => setShut((x) => ({ ...x, ['g:' + gname]: !gShut }))} aria-expanded={!gShut}>
            <span className="text-sm font-semibold text-heading">{gname}</span>
            <span className="text-[11px] text-muted">{sens ? 'Admin only · locked' : `${gTick} of ${gTot}`} {gShut ? '▸' : '▾'}</span>
          </button>
          {sens && !gShut && <p className="px-5 py-2 text-[11px] text-muted">These are Admin only and locked at the database. They never open on a tick. What is shown is the current state.</p>}
          {gname === 'Finance' && !gShut && <p className="px-5 py-2 text-[11px] text-muted" data-testid="finance-access-note">Finance shows money (sell, cost, profit, receivables, payables). All boxes start unticked; Admin always has all of it. View opens that page or report in the Finance menu (RKS only); Use lets them download its tables as Excel, PDF or CSV. &quot;Click a figure&quot; lets them open the bookings behind a number and one booking&apos;s money. The Finance menu item appears once any Finance View is ticked.</p>}
          {!gShut && pages.map(([page, items]) => {
        const isShut = shut[page] ?? false
        const list = [...items.entries()]
        const n = list.reduce((a, [, it]) => a + (it.view?.granted ? 1 : 0) + (it.use?.granted ? 1 : 0), 0)
        const tot = list.reduce((a, [, it]) => a + (it.view ? 1 : 0) + (it.use ? 1 : 0), 0)
        return (
          <div key={page} className="border-b border-line last:border-0">
            <button className="flex w-full items-center justify-between px-5 py-2.5 text-left hover:bg-surface-2" onClick={() => setShut((s) => ({ ...s, [page]: !isShut }))} aria-expanded={!isShut}>
              <span className="text-[13px] font-semibold text-heading">{page}</span>
              <span className="text-[11px] text-muted">{n} of {tot} {isShut ? '▸' : '▾'}</span>
            </button>
            {!isShut && (
              <table className="w-full text-left text-sm">
                <thead><tr className="text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-1.5 font-medium">Function</th><th className="px-3 py-1.5 text-center font-medium">View</th><th className="px-3 py-1.5 text-center font-medium">Use</th></tr></thead>
                <tbody>
                  {list.map(([st, it]) => (
                    <tr key={st} className="border-t border-line/60">
                      <td className="px-5 py-1.5 text-[13px] text-heading">{it.label}{!it.view && it.use?.requires && <span className="ml-2 text-[11px] text-muted">needs: {needLabel(it.use.requires)}</span>}</td>
                      <td className="px-3 py-1.5 text-center">{it.view ? <input type="checkbox" className="accent-primary" checked={it.view.granted} disabled={sens} aria-label={`View ${it.label}`} onChange={(e) => void tick(it.view!, e.target.checked)} /> : ''}</td>
                      <td className="px-3 py-1.5 text-center">{it.use ? <input type="checkbox" className="accent-primary" checked={it.use.granted} aria-label={`Use ${it.label}`}
                        disabled={sens || (!it.use.granted && !!it.use.requires && !rows.find((x) => x.key === it.use!.requires)?.granted)}
                        title={!it.use.granted && it.use.requires && !rows.find((x) => x.key === it.use!.requires)?.granted ? `Tick View first: ${needLabel(it.use.requires)}` : undefined}
                        onChange={(e) => void tick(it.use!, e.target.checked)} /> : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )
      })}
        </div>
        )
      })}
      {groups.length === 0 && <p className="px-5 py-6 text-sm text-muted">Nothing matches.</p>}
      <p className="border-t border-line px-5 py-2.5 text-[11px] text-muted">Always Admin only, never tickable: {rksCo ? 'People and Permissions' : rks ? 'Users and Permissions' : 'Users & Roles'}, company access, access changes, Preview as user, the access log, the closing override, and reopening a finalised SOA.</p>

      {showLog && (
        <div className="border-t border-line" data-testid="access-log">
          <p className="px-5 py-2.5 text-sm font-semibold text-heading">Audit trail: every tick change with the old and new state, who made it and when</p>
          {!log ? <Loading /> : log.length === 0 ? <p className="px-5 pb-4 text-sm text-muted">No changes yet.</p> : (
            <table className="w-full text-left text-xs">
              <thead><tr className="text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-1.5 font-medium">When</th><th className="px-3 py-1.5 font-medium">Who</th><th className="px-3 py-1.5 font-medium">What</th></tr></thead>
              <tbody>{log.map((c, i) => (
                <tr key={i} className="border-t border-line/60"><td className="px-5 py-1.5 text-muted">{fmtDateTime(c.changed_at)}</td><td className="px-3 py-1.5">{c.actor}</td><td className="px-3 py-1.5">{c.label ? baseLabel(c.label) : c.key} <span className="text-muted">({c.key.endsWith('.use') ? 'Use' : 'View'})</span> <span className="font-semibold">{c.action === 'ticked' ? 'Off \u2192 On' : c.action === 'unticked' ? 'On \u2192 Off' : c.action}</span><span className="text-muted">{c.how ? ` · ${c.how}` : ''}</span></td></tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}
    </Card>
  )
}
