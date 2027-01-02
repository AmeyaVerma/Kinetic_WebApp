import { useBackState } from '../../lib/backState'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search, ChevronDown, ChevronRight, Lock } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { Badge } from '../ui/Badge'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { forgetAccessCache } from '../../lib/access'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyKind, useFfKind } from '../../lib/company'
import { SimpleViewSwitch } from './SimpleViewSwitch'
import { ApproversCard } from './ApproversCard'
import { accessSetsOf, setDifference } from '../../lib/rksAccessSets'
import { KL_PRESETS, KL_PRESET_NAMES, type KlPreset } from '../../lib/klDomain'

/**
 * Siddharth 29–34 (RKS): the Permissions page. Left, every employee (searchable); right, the picked person's own ticks, one folding,
 * searchable section per module. It is built only on the existing personal ticks (person_grants / set_grant / copy_grants / access_changes,
 * the same calls the Detailed access card uses); the database enforces them (access_new, my_access, 0833). Admin only.
 */

export interface PermPerson { user_id: string; name: string; email: string; role: string; status: string; last_sign_in: string | null; kyc_status: string | null; username: string | null }
export interface TickRow { key: string; page: string; label: string; kind: 'view' | 'use'; requires: string | null; sort: number; granted: boolean; set_by: string | null; set_at: string | null }
interface Change { changed_at: string; actor: string; person: string; key: string; label: string | null; action: string; how: string | null }

export const isAdminRole = (r: string) => r === 'admin' || r === 'management'
export const roleWord = (r: string) => (r === 'admin' ? 'Admin' : r === 'management' ? 'Admin (read-only)' : 'Staff')
export const stemOf = (k: string) => k.replace(/\.(view|use)$/, '')
export const baseLabel = (l: string) => l.replace(/: (see|do)$/, '')

/** Everyone in the active company who is not a customer or agent (access_people, Admin only). */
export function usePermPeople() {
  const [people, setPeople] = useState<PermPerson[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('access_people')
    if (error) { setErr(error.message); setPeople([]); return }
    setErr(null)
    setPeople((data as PermPerson[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])
  return { people, err, reload: load }
}

/** Siddharth 32: which items are Money and which are Admin only, from access_items of the active company (Admin reads it). */
export interface ItemTags { money: Set<string>; adminOnly: Set<string> }
export function useItemTags(): ItemTags {
  const company = useAuthStore((s) => s.activeCompanyId)
  const [rows, setRows] = useState<{ key: string; money: boolean; admin_only: boolean }[]>([])
  useEffect(() => {
    if (!company) return
    let live = true
    void supabase.from('access_items').select('key,money,admin_only').eq('company_id', company).limit(5000).then(({ data }) => { if (live) setRows((data as typeof rows) ?? []) })
    return () => { live = false }
  }, [company])
  return useMemo(() => ({ money: new Set(rows.filter((r) => r.money).map((r) => r.key)), adminOnly: new Set(rows.filter((r) => r.admin_only).map((r) => r.key)) }), [rows])
}

/** One person's ticks (person_grants). */
export function usePersonTicks(userId: string | null) {
  const [rows, setRows] = useState<TickRow[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const rksCo = useFfKind() === 'rks' // KR5: RKS and Kinetic
  const load = useCallback(async () => {
    if (!userId) { setRows(null); return }
    const { data, error } = await supabase.rpc('person_grants', { p_user: userId })
    if (error) { setErr(/could not find the function/i.test(error.message) ? 'The permission list is not switched on yet.' : error.message); setRows([]); return }
    setErr(null)
    // RKS final (Finance): the Finance Agents tab is gone (Part D), so its box is no longer offered at RKS
    setRows(((data as TickRow[]) ?? []).filter((r) => !(rksCo && r.key.startsWith('fin.agents'))))
  }, [userId, rksCo])
  useEffect(() => { setRows(null); void load() }, [load])
  return { rows, err, reload: load }
}

/**
 * Siddharth 31: See / Edit / Approve. The ticks model has a See (".view") and a do (".use") tick per function. Where the "do" is a decision
 * (an approval type, or an approve / decide button) it is shown in the Approve column; every other "do" is Edit.
 */
export const isApproveKey = (k: string) => (/^appr\.type\./.test(k) && k.endsWith('.use')) || /\.(approve[a-z_]*|decide)\.use$/.test(k)

/** One line on the page: a function with its See and Edit (or Approve) ticks. */
export interface Line { stem: string; label: string; view?: TickRow; use?: TickRow }
/** Bug 11: the catalogue has a few keys under "Master Data"; they belong with the other Masters, so there is one section. */
export const pageOf = (page: string) => (page === 'Master Data' ? 'Masters' : page)
export function linesByPage(rows: TickRow[], q: string): [string, Line[]][] {
  const s = q.trim().toLowerCase()
  const pages = new Map<string, Map<string, Line>>()
  for (const r of rows) {
    if (s && !`${r.page} ${r.label} ${r.key}`.toLowerCase().includes(s)) continue
    const page = pageOf(r.page)
    const pg = pages.get(page) ?? new Map<string, Line>()
    const st = stemOf(r.key)
    const it = pg.get(st) ?? { stem: st, label: baseLabel(r.label) }
    if (r.kind === 'view') it.view = r; else it.use = r
    pg.set(st, it)
    pages.set(page, pg)
  }
  return [...pages.entries()].map(([p, m]) => [p, [...m.values()]] as [string, Line[]])
}

export function RksPermissions({ view = 'ticks' }: { view?: 'ticks' | 'overview' } = {}) {
  const { people, err } = usePermPeople()
  const coKind = useCompanyKind()
  const [q, setQ] = useBackState('rks-permissions.q', '')
  const [pick, setPick] = useState<string | null>(null)
  const list = useMemo(() => (people ?? []).filter((p) => !q.trim() || `${p.name} ${p.email} ${p.username ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), [people, q])
  if (!people) return <Loading />
  const person = people.find((p) => p.user_id === pick) ?? null
  return (<>
    {coKind !== 'fedrex' && view === 'ticks' && <div className="mb-4"><ApproversCard /></div>}
    <div className="grid gap-4 lg:grid-cols-[280px_1fr]" data-testid="rks-permissions">
      <Card className="h-fit overflow-hidden">
        <div className="border-b border-line p-3">
          <div className="flex items-center gap-2 rounded-input border border-line bg-surface px-2 py-1.5">
            <Search size={14} className="shrink-0 text-muted" />
            <input className="w-full bg-transparent text-sm outline-none" placeholder="Search an employee" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search an employee" />
          </div>
        </div>
        {err && <p className="px-3 py-2 text-xs text-danger">{err}</p>}
        <div className="max-h-[70vh] overflow-y-auto p-1.5">
          {list.map((p) => (
            <button key={p.user_id} onClick={() => setPick(p.user_id)}
              className={`flex w-full items-center justify-between gap-2 rounded-btn px-3 py-2 text-left hover:bg-surface-2 ${p.user_id === person?.user_id ? 'bg-primary/10' : ''}`}>
              <span className="min-w-0">
                <span className={`block truncate text-[13px] ${p.user_id === person?.user_id ? 'font-semibold text-heading' : 'text-body'}`}>{p.name}</span>
                <span className="block truncate text-[11px] text-muted">{p.email}</span>
              </span>
              <span className="shrink-0 text-[11px] text-muted">{roleWord(p.role)}{p.status !== 'Active' ? ` · ${p.status}` : ''}</span>
            </button>
          ))}
          {list.length === 0 && <p className="px-3 py-4 text-sm text-muted">No one matches.</p>}
        </div>
      </Card>
      <div className="min-w-0">
        {person ? (view === 'overview' ? <PersonOverview key={person.user_id} person={person} /> : <PersonTicks key={person.user_id} person={person} colleagues={people} />)
          : <Card className="p-6 text-sm text-muted">{view === 'overview' ? 'Pick an employee on the left to read, in plain words, what they can do.' : 'Pick an employee on the left to see and change what they may open and do.'}</Card>}
      </div>
    </div>
  </>)
}

function PersonTicks({ person, colleagues }: { person: PermPerson; colleagues: PermPerson[] }) {
  const admin = isAdminRole(person.role)
  const { rows, err, reload } = usePersonTicks(admin ? null : person.user_id)
  const [q, setQ] = useBackState('permissions.q', '')
  const [only, setOnly] = useBackState<'all' | 'money'>('permissions.only', 'all')
  const tags = useItemTags()
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [copyFrom, setCopyFrom] = useState('')
  const [showLog, setShowLog] = useState(false)
  const [log, setLog] = useState<Change[] | null>(null)
  const kineticCo = useCompanyKind() === 'kinetic'
  const rksCo = useCompanyKind() === 'rks'
  const [preset, setPreset] = useState<KlPreset | ''>('')
  const [rksSet, setRksSet] = useState('')
  const sets = accessSetsOf(useCompanyKind())

  const loadLog = useCallback(async () => {
    const { data } = await supabase.rpc('access_changes', { p_user: person.user_id, p_limit: 100 })
    setLog((data as Change[]) ?? [])
  }, [person.user_id])
  useEffect(() => { if (showLog) void loadLog() }, [showLog, loadLog])

  const lineTag = useCallback((l: Line) => {
    const ks = [l.view?.key, l.use?.key].filter((k): k is string => !!k)
    return { money: ks.some((k) => tags.money.has(k)), adminOnly: ks.length > 0 && ks.every((k) => tags.adminOnly.has(k)), lockedKeys: new Set(ks.filter((k) => tags.adminOnly.has(k))) }
  }, [tags])
  const sections = useMemo(() => linesByPage(rows ?? [], q)
    .map(([p, ls]) => [p, only === 'money' ? ls.filter((l) => { const t = lineTag(l); return t.money || t.lockedKeys.size > 0 }) : ls] as [string, Line[]])
    .filter(([, ls]) => ls.length > 0), [rows, q, only, lineTag])
  const byKey = useMemo(() => new Map((rows ?? []).map((r) => [r.key, r])), [rows])

  const setTick = async (r: TickRow, on: boolean) => {
    setBusy(true)
    const { error } = await supabase.rpc('set_grant', { p_user: person.user_id, p_key: r.key, p_on: on })
    if (!error) forgetAccessCache()
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: `${baseLabel(r.label)} (${r.kind === 'view' ? 'See' : isApproveKey(r.key) ? 'Approve' : 'Edit'}): ${on ? 'ticked' : 'unticked'} for ${person.name}.` })
    await reload()
    if (showLog) await loadLog()
    setBusy(false)
  }
  /** Tick or untick a whole section: Sees first, then the Edits that need them. */
  const setSection = async (page: string, lines: Line[], on: boolean) => {
    setBusy(true); setMsg(null)
    const views = lines.map((l) => l.view).filter((r): r is TickRow => !!r && r.granted !== on && (!on || !tags.adminOnly.has(r.key)))
    const uses = lines.map((l) => l.use).filter((r): r is TickRow => !!r && r.granted !== on && (!on || !tags.adminOnly.has(r.key)))
    const order = on ? [...views, ...uses] : [...uses, ...views]
    let failed: string | null = null; let n = 0
    for (const r of order) {
      if (on && r.requires && !byKey.get(r.requires)?.granted && !views.some((v) => v.key === r.requires)) continue
      const { error } = await supabase.rpc('set_grant', { p_user: person.user_id, p_key: r.key, p_on: on })
      if (error) { failed = error.message; break }
      n++
    }
    forgetAccessCache()
    setMsg(failed ? { ok: false, text: `${n} changed, then: ${failed}` } : { ok: true, text: `${page}: ${n} ${n === 1 ? 'tick' : 'ticks'} ${on ? 'added' : 'removed'} for ${person.name}.` })
    await reload()
    if (showLog) await loadLog()
    setBusy(false)
  }
  const copy = async () => {
    const from = colleagues.find((c) => c.user_id === copyFrom)
    if (!from) return
    if (!window.confirm(`Give ${person.name} exactly the same ticks as ${from.name}? Their current ticks are replaced. You can change any box afterwards.`)) return
    setBusy(true)
    const { data, error } = await supabase.rpc('copy_grants', { p_from: copyFrom, p_to: person.user_id })
    if (!error) forgetAccessCache()
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: `${person.name} now has ${data as number} ticks, copied from ${from.name}.` })
    setCopyFrom('')
    await reload()
    if (showLog) await loadLog()
    setBusy(false)
  }

  /** P11 K20 (Kinetic): put a preset's ticks on this person. Adds only (existing ticks stay), Sees first, never an Admin-only key. */
  const applyPreset = async () => {
    if (!preset) return
    const keys = new Set(KL_PRESETS[preset])
    const todo = (rows ?? []).filter((r) => keys.has(r.key) && !r.granted && !tags.adminOnly.has(r.key))
    if (todo.length === 0) { setMsg({ ok: true, text: `${person.name} already has every ${preset} tick.` }); return }
    if (!window.confirm(`Add the ${preset} preset to ${person.name}? ${todo.length} ${todo.length === 1 ? 'tick is' : 'ticks are'} added; ticks they already have stay. You can change any box afterwards.`)) return
    setBusy(true); setMsg(null)
    const order = [...todo.filter((r) => r.kind === 'view'), ...todo.filter((r) => r.kind === 'use')]
    let failed: string | null = null; let n = 0
    for (const r of order) {
      const { error } = await supabase.rpc('set_grant', { p_user: person.user_id, p_key: r.key, p_on: true })
      if (error) { failed = error.message; break }
      n++
    }
    forgetAccessCache()
    setMsg(failed ? { ok: false, text: `${n} added, then: ${failed}` } : { ok: true, text: `${preset} preset: ${n} ${n === 1 ? 'tick' : 'ticks'} added for ${person.name}.` })
    setPreset('')
    await reload()
    if (showLog) await loadLog()
    setBusy(false)
  }

  /** F188: a job's ready-made set. Apply adds what is missing; Reset makes the access exactly the set. The database does it in one go. */
  const applySet = async (exact: boolean) => {
    if (!rksSet) return
    const { add, remove } = setDifference(sets[rksSet].keys, (rows ?? []).filter((r) => r.granted).map((r) => r.key), tags.adminOnly)
    if (!add.length && !(exact && remove.length)) { setMsg({ ok: true, text: exact ? `${person.name} already has exactly the ${rksSet} set.` : `${person.name} already has everything in the ${rksSet} set.` }); return }
    const t = (n: number) => `${n} ${n === 1 ? 'tick' : 'ticks'}`
    if (!window.confirm(exact ? `Reset ${person.name} to the ${rksSet} set? ${t(add.length)} added and ${t(remove.length)} taken away.` : `Add the ${rksSet} set to ${person.name}? ${t(add.length)} added. What they already have stays.`)) return
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('rks_access_set_apply', { p_user: person.user_id, p_keys: sets[rksSet].keys, p_exact: exact })
    const d = data as { added: number; removed: number } | null
    if (!error) { forgetAccessCache(); setRksSet('') }
    setMsg(error ? { ok: false, text: `Nothing was changed. ${error.message}` } : { ok: true, text: `${rksSet} set: ${t(d?.added ?? 0)} added${exact ? `, ${d?.removed ?? 0} taken away` : ''} for ${person.name}.` })
    await reload()
    if (showLog) await loadLog()
    setBusy(false)
  }

  if (admin) {
    return (
      <Card className="p-5">
        <p className="text-sm font-semibold text-heading">{person.name}</p>
        <p className="mt-1 text-sm text-muted">{person.role === 'admin' ? 'An Admin sees and does everything, so there is nothing to tick.' : 'Admin (read-only) sees everything and changes nothing.'}</p>
        {rksCo && person.role === 'admin' && <SimpleViewSwitch person={person} />}
      </Card>
    )
  }
  if (!rows) return <Loading />
  const granted = rows.filter((r) => r.granted && !tags.adminOnly.has(r.key)).length
  const tickable = rows.filter((r) => !tags.adminOnly.has(r.key)).length
  const searching = !!q.trim()
  return (
    <Card className="overflow-hidden" data-testid="person-ticks">
      <div className="space-y-3 border-b border-line px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-heading">{person.name} <span className="ml-1 text-xs font-normal text-muted">{granted} of {tickable} ticked</span></p>
          <p className="text-xs text-muted">One section per module. See opens a page, tab or field; Edit lets {person.name} change it; Approve lets them decide requests of that kind (never their own). Edit and Approve need See. Unticking a See also unticks the Edits that need it. Every change is recorded.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-input border border-line bg-surface px-2 py-1.5">
            <Search size={14} className="shrink-0 text-muted" />
            <input className="w-full bg-transparent text-sm outline-none" placeholder="Search a page, tab, field or button" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search a permission" />
          </div>
          <select className="rounded-input border border-line bg-surface px-2 py-1.5 text-sm" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} aria-label="Copy access from">
            <option value="">Copy access from…</option>
            {colleagues.filter((c) => c.user_id !== person.user_id && !isAdminRole(c.role)).map((c) => <option key={c.user_id} value={c.user_id}>{c.name}</option>)}
          </select>
          <Button size="sm" variant="secondary" disabled={!copyFrom || busy} onClick={() => void copy()}>Copy</Button>
          {Object.keys(sets).length > 0 && (
            <span className="order-last flex basis-full flex-wrap items-center gap-2" data-testid="access-sets">
              <select className="rounded-input border border-line bg-surface px-2 py-1.5 text-sm" value={rksSet} onChange={(e) => setRksSet(e.target.value)} aria-label="Ready-made access set">
                <option value="">Ready-made set…</option>
                {Object.keys(sets).map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <Button size="sm" variant="secondary" disabled={!rksSet || busy} title="Adds what is missing; what they have stays" onClick={() => void applySet(false)}>Apply</Button>
              <Button size="sm" variant="ghost" disabled={!rksSet || busy} title="Makes their access exactly this set" onClick={() => void applySet(true)}>Reset to it</Button>
              {rksSet && <span className="w-full text-xs text-muted">{sets[rksSet].about}</span>}
            </span>
          )}
          {kineticCo && (
            <>
              <select className="rounded-input border border-line bg-surface px-2 py-1.5 text-sm" value={preset} onChange={(e) => setPreset(e.target.value as KlPreset | '')} aria-label="Start from a preset">
                <option value="">Start from a preset…</option>
                {KL_PRESET_NAMES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <Button size="sm" variant="secondary" disabled={!preset || busy} onClick={() => void applyPreset()}>Apply</Button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={() => setShowLog((v) => !v)}>{showLog ? 'Hide access log' : 'Access log'}</Button>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {([['all', 'All'], ['money', 'Money and Admin only']] as const).map(([k, l]) => (
            <button key={k} onClick={() => setOnly(k)} className={`rounded-btn px-2 py-1 ${only === k ? 'bg-primary text-white' : 'border border-line text-muted'}`}>{l}</button>
          ))}
          <span className="self-center text-muted">Admin-only items are locked: staff can never be given them, ticked or not.</span>
        </div>
        {err && <p className="text-xs text-danger">{err}</p>}
        {msg && <p className={`text-xs ${msg.ok ? 'text-primary' : 'text-danger'}`}>{msg.text}</p>}
      </div>

      {sections.map(([page, lines]) => {
        const isOpen = open[page] ?? searching
        const all = lines.flatMap((l) => [l.view, l.use]).filter((r): r is TickRow => !!r && !tags.adminOnly.has(r.key))
        const on = all.filter((r) => r.granted).length
        return (
          <div key={page} className="border-b border-line last:border-0">
            <div className="flex items-center gap-3 bg-surface-2/60 px-4 py-2.5">
              {all.length > 0 ? (
                <input type="checkbox" className="accent-primary" aria-label={`Tick all of ${page}`} disabled={busy}
                  checked={on === all.length} ref={(el) => { if (el) el.indeterminate = on > 0 && on < all.length }}
                  onChange={(e) => void setSection(page, lines, e.target.checked)} />
              ) : <span className="inline-block w-[13px]" aria-hidden />}
              <button className="flex flex-1 items-center justify-between text-left" onClick={() => setOpen((o) => ({ ...o, [page]: !isOpen }))} aria-expanded={isOpen}>
                <span className="text-[13px] font-semibold text-heading">{page}</span>
                <span className="flex items-center gap-1 text-[11px] text-muted">{all.length === 0 ? 'Admin only, locked' : `${on} of ${all.length}`} {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
              </button>
            </div>
            {isOpen && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-left text-sm">
                  <thead><tr className="text-[11px] uppercase tracking-wide text-muted"><th className="px-4 py-1.5 font-medium">Function</th><th className="w-16 px-2 py-1.5 text-center font-medium">See</th><th className="w-16 px-2 py-1.5 text-center font-medium">Edit</th><th className="w-16 px-2 py-1.5 text-center font-medium">Approve</th></tr></thead>
                  <tbody>
                    {lines.map((l) => {
                      const needs = !l.view && l.use?.requires ? byKey.get(l.use.requires) : undefined
                      const useBlocked = !!l.use && !l.use.granted && !!l.use.requires && !byKey.get(l.use.requires)?.granted
                      const t = lineTag(l)
                      const locked = (r?: TickRow) => !!r && t.lockedKeys.has(r.key)
                      const lockCell = <span className="inline-flex items-center text-warning" title="Admin only: staff can never be given this"><Lock size={13} aria-label="Admin only, locked" /></span>
                      return (
                        <tr key={l.stem} className="border-t border-line/60">
                          <td className="px-4 py-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`text-[13px] ${t.adminOnly ? 'text-muted' : 'text-heading'}`}>{l.label}</span>
                              {t.money && <Badge tone="warn" label="Money" />}
                              {t.lockedKeys.size > 0 && <Badge tone="neutral" label="Admin-only" />}
                            </div>
                            {needs && <p className="text-[11px] text-muted">needs See on: {baseLabel(needs.label)}</p>}
                          </td>
                          <td className="px-2 py-1.5 text-center">{l.view && (locked(l.view) ? lockCell : <input type="checkbox" className="accent-primary" checked={l.view.granted} disabled={busy} aria-label={`See ${l.label}`} onChange={(e) => void setTick(l.view!, e.target.checked)} />)}</td>
                          {(['edit', 'approve'] as const).map((col) => (
                            <td key={col} className="px-2 py-1.5 text-center">{l.use && (col === 'approve') === isApproveKey(l.use.key) && (locked(l.use) ? lockCell : <input type="checkbox" className="accent-primary" checked={l.use.granted} disabled={busy || useBlocked} aria-label={`${col === 'approve' ? 'Approve' : 'Edit'} ${l.label}`}
                              title={useBlocked ? 'Tick See first' : undefined} onChange={(e) => void setTick(l.use!, e.target.checked)} />)}</td>
                          ))}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )
      })}
      {sections.length === 0 && <p className="px-4 py-6 text-sm text-muted">Nothing matches.</p>}

      {showLog && (
        <div className="border-t border-line" data-testid="access-log">
          <p className="px-4 py-2.5 text-sm font-semibold text-heading">Access log: every tick change, who made it and when</p>
          {!log ? <Loading /> : log.length === 0 ? <p className="px-4 pb-4 text-sm text-muted">No changes yet.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead><tr className="text-[11px] uppercase tracking-wide text-muted"><th className="px-4 py-1.5 font-medium">When</th><th className="px-3 py-1.5 font-medium">Who</th><th className="px-3 py-1.5 font-medium">What</th></tr></thead>
                <tbody>{log.map((c, i) => (
                  <tr key={i} className="border-t border-line/60"><td className="whitespace-nowrap px-4 py-1.5 text-muted">{fmtDateTime(c.changed_at)}</td><td className="px-3 py-1.5">{c.actor}</td><td className="px-3 py-1.5">{c.label ? baseLabel(c.label) : c.key} <span className="text-muted">({c.key.endsWith('.use') ? (isApproveKey(c.key) ? 'Approve' : 'Edit') : 'See'})</span> <span className="font-semibold">{c.action === 'ticked' ? 'Off → On' : c.action === 'unticked' ? 'On → Off' : c.action}</span><span className="text-muted">{c.how ? ` · ${c.how}` : ''}</span></td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

/**
 * Siddharth 160: only the people on the Overview viewers list (Siddharth, Seema, Rohit; SQL 0910) see the Overview.
 * Until 0910 is applied the function is missing, and the Overview shows to Admins only.
 */
export function useOverviewAllowed(): boolean | null {
  const role = useAuthStore((s) => s.profile?.role)
  const company = useAuthStore((s) => s.activeCompanyId)
  const [ok, setOk] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void supabase.rpc('can_see_access_overview').then(({ data, error }) => {
      if (!live) return
      if (error) setOk(role === 'admin') // 0910 not applied yet: Admins only
      else setOk(!!data)
    })
    return () => { live = false }
  }, [role, company])
  return ok
}

/** Siddharth 33: what one person can do, in plain words, built from their ticks. Replaces "Compare roles" on RKS. */
const listWords = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
function PersonOverview({ person }: { person: PermPerson }) {
  const admin = isAdminRole(person.role)
  const { rows, err } = usePersonTicks(admin ? null : person.user_id)
  const tags = useItemTags()
  const summary = useMemo(() => {
    const out: { page: string; change: string[]; look: string[]; approve: string[]; money: boolean }[] = []
    const closed: string[] = []
    const lockedButTicked: string[] = []
    for (const [page, lines] of linesByPage(rows ?? [], '')) {
      const change: string[] = []; const look: string[] = []; const approve: string[] = []; let money = false
      for (const l of lines) {
        const v = !!l.view?.granted && !tags.adminOnly.has(l.view.key)
        const u = !!l.use?.granted && !tags.adminOnly.has(l.use.key)
        if ((l.view?.granted && tags.adminOnly.has(l.view.key)) || (l.use?.granted && tags.adminOnly.has(l.use.key))) lockedButTicked.push(l.label)
        if (u && l.use && isApproveKey(l.use.key)) approve.push(l.label)
        else if (u) change.push(l.label)
        else if (v) look.push(l.label)
        if ((v || u) && [l.view?.key, l.use?.key].some((k) => k && tags.money.has(k))) money = true
      }
      if (change.length + look.length + approve.length) out.push({ page, change, look, approve, money })
      else closed.push(page)
    }
    return { out, closed, lockedButTicked }
  }, [rows, tags])

  if (admin) {
    return <Card className="p-5"><p className="text-sm font-semibold text-heading">{person.name}</p><p className="mt-1 text-sm text-body">{person.role === 'admin' ? `${person.name} is an Admin: they can open every page and do everything, including the Admin-only items.` : `${person.name} is Admin (read-only): they can open every page but change nothing.`}</p></Card>
  }
  if (!rows) return <Loading />
  return (
    <Card className="space-y-4 p-5" data-testid="person-overview">
      <div>
        <p className="text-sm font-semibold text-heading">What {person.name} can do</p>
        <p className="text-xs text-muted">{roleWord(person.role)} · {person.status}. Read from their own ticks; Admin-only items stay closed to staff whatever is ticked.</p>
      </div>
      {err && <p className="text-xs text-danger">{err}</p>}
      {summary.out.length === 0 && <p className="text-sm text-body">{person.name} has no ticks yet, so they can open only Home, Settings and Help.</p>}
      {summary.out.map((m) => (
        <div key={m.page} className="border-t border-line pt-3">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-heading">{m.page}{m.money && <Badge tone="warn" label="Money" />}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[13px] text-body">
            {m.change.length > 0 && <li>Can open and change: {listWords(m.change)}.</li>}
            {m.look.length > 0 && <li>Can only look at: {listWords(m.look)}.</li>}
            {m.approve.length > 0 && <li>Can approve or reject (never their own): {listWords(m.approve)}.</li>}
          </ul>
        </div>
      ))}
      {summary.closed.length > 0 && <p className="border-t border-line pt-3 text-[13px] text-body"><span className="font-semibold text-heading">Cannot open:</span> {listWords(summary.closed)}.</p>}
      {summary.lockedButTicked.length > 0 && <p className="text-[12px] text-muted">Ticked but closed because they are Admin-only: {listWords(summary.lockedButTicked)}.</p>}
    </Card>
  )
}
