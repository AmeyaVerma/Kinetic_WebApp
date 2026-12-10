import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

interface Row { key: string; page: string; label: string; kind: 'view' | 'use'; requires: string | null; sort: number; granted: boolean; set_by: string | null; set_at: string | null }
interface Change { changed_at: string; actor: string; person: string; key: string; label: string | null; action: string; how: string | null }
interface Colleague { user_id: string; name: string; role: string }

/** A15: the six folding groups. Sensitive keys (rates, profit, bank match) are Admin only and never open on a tick. */
const GROUPS = ['Bookings and lifecycle', 'Parties and masters', 'Invoicing and SOA', 'Approvals I can give', 'Reports and Home cards', 'Sensitive (rates, profit, bank match)'] as const
const SENSITIVE = /(^|\.)(rates?|gp|profit|sell|buy|rebate|bank_match|bank)(\.|$)|profit|bank match|rebate/i
const GROUP_OF_PAGE: Record<string, (typeof GROUPS)[number]> = {
  'Booking (RKS)': GROUPS[0], 'Bookings (RKS)': GROUPS[0], Tracker: GROUPS[0], DSR: GROUPS[0], Detention: GROUPS[0], Everywhere: GROUPS[0],
  'Customers / Parties': GROUPS[1], Agents: GROUPS[1], Masters: GROUPS[1], 'Master Data': GROUPS[1],
  'Accounts / Invoicing': GROUPS[2], 'SOA (statements of account)': GROUPS[2],
  Approvals: GROUPS[3], Home: GROUPS[4], Reports: GROUPS[4], Settings: GROUPS[4],
}
const groupOfRow = (r: { key: string; label: string; page: string }): (typeof GROUPS)[number] => (SENSITIVE.test(r.key) || SENSITIVE.test(r.label) ? GROUPS[5] : GROUP_OF_PAGE[r.page] ?? GROUPS[0])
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
  const [q, setQ] = useState('')
  const [shut, setShut] = useState<Record<string, boolean>>({})
  const [log, setLog] = useState<Change[] | null>(null)
  const [showLog, setShowLog] = useState(false)
  const [copyFrom, setCopyFrom] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('person_grants', { p_user: person.userId })
    if (error) { setMsg({ ok: false, text: /could not find the function/i.test(error.message) ? 'The permission list is not switched on yet.' : error.message }); setRows([]); return }
    setRows((data as Row[]) ?? [])
  }, [person.userId])
  const loadLog = useCallback(async () => {
    const { data } = await supabase.rpc('access_changes', { p_user: person.userId, p_limit: 100 })
    setLog((data as Change[]) ?? [])
  }, [person.userId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (showLog) void loadLog() }, [showLog, loadLog])

  const tick = async (r: Row, on: boolean) => {
    const { error } = await supabase.rpc('set_grant', { p_user: person.userId, p_key: r.key, p_on: on })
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
      const pages = byGroup.get(g) ?? new Map()
      const pg = pages.get(r.page) ?? new Map()
      const st = stem(r.key)
      const it = pg.get(st) ?? { label: baseLabel(r.label) }
      if (r.kind === 'view') it.view = r; else it.use = r
      pg.set(st, it); pages.set(r.page, pg); byGroup.set(g, pages)
    }
    return GROUPS.filter((g) => byGroup.has(g)).map((g) => [g, [...(byGroup.get(g) as Map<string, Map<string, { view?: Row; use?: Row; label: string }>>).entries()]] as const)
  }, [rows, q])

  if (!rows) return <Loading />
  const granted = rows.filter((r) => r.granted).length
  // G6: role templates. A template only ADDS ticks (never removes one), never touches the Sensitive group, and an Admin can change any box afterwards.
  const TEMPLATES: Record<string, { view: number[]; use: number[] }> = {
    Sales: { view: [0, 1, 3, 4], use: [0, 1] }, Operations: { view: [0, 1, 3, 4], use: [0] }, Documents: { view: [0, 1, 4], use: [0] },
    Finance: { view: [0, 1, 2, 3, 4], use: [2] }, 'Read-only': { view: [0, 1, 2, 3, 4], use: [] },
  }
  const applyTemplate = async (name: string) => {
    const t = TEMPLATES[name]
    if (!t || !window.confirm(`Tick the ${name} set of boxes for ${person.name}? Existing ticks stay. Sensitive boxes (rates, profit, bank) are never ticked by a template.`)) return
    let n = 0
    for (const kind of ['view', 'use'] as const) {
      for (const r of rows) {
        if (r.kind !== kind || r.granted) continue
        const g = GROUPS.indexOf(groupOfRow(r))
        if (g === 5 || !t[kind].includes(g)) continue
        const { error } = await supabase.rpc('set_grant', { p_user: person.userId, p_key: r.key, p_on: true })
        if (!error) n++
      }
    }
    setMsg({ ok: true, text: `${name} template: ${n} boxes ticked for ${person.name}.` })
    await load()
    if (showLog) await loadLog()
  }
  const needLabel = (k: string | null) => (k ? baseLabel(rows.find((x) => x.key === k)?.label ?? k) : '')
  return (
    <Card className="overflow-hidden" data-testid="person-permissions">
      <div className="space-y-3 border-b border-line px-5 py-3">
        <div>
          <p className="text-sm font-semibold text-heading">Detailed access <span className="ml-1 text-xs font-normal text-muted">{granted} of {rows.length} ticked</span></p>
          <p className="text-xs text-muted">One View and one Use box for every page, tab and button. Use needs View; unticking a View also unticks the Uses that need it. This list is being prepared: it does not change what {person.name} can do yet. Every change is recorded below.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="rounded-input border border-line bg-surface px-3 py-1.5 text-sm" placeholder="Search a page or function" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="rounded-input border border-line bg-surface px-2 py-1.5 text-sm" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} aria-label="Copy access from">
            <option value="">Copy access from…</option>
            {colleagues.filter((c) => c.user_id !== person.userId && c.role !== 'admin' && c.role !== 'management').map((c) => <option key={c.user_id} value={c.user_id}>{c.name}</option>)}
          </select>
          <Button size="sm" variant="secondary" disabled={!copyFrom} onClick={() => void copy()}>Copy</Button>
          <select className="rounded-input border border-line bg-surface px-2 py-1.5 text-sm" value="" onChange={(e) => { if (e.target.value) void applyTemplate(e.target.value) }} aria-label="Start from a role template">
            <option value="">Start from a template…</option>
            {Object.keys(TEMPLATES).map((k) => <option key={k}>{k}</option>)}
          </select>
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
      <p className="border-t border-line px-5 py-2.5 text-[11px] text-muted">Always Admin only, never tickable: Users &amp; Roles, company access, access changes, Preview as user, the access log, the closing override, and reopening a finalised SOA.</p>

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
