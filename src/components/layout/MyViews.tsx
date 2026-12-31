import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowDown, ArrowUp, Check, Pencil, Star, Trash2, X } from 'lucide-react'
import { useMyViews, viewLink, type MyView } from '../../lib/myViews'
import { isFxView, isListPage, SaveForm } from '../list/SaveView'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyKind } from '../../lib/company'
import { useDismiss } from '../../lib/useDismiss'

/** Reads the person's views once per company, and counts them now and then while the tab is on screen. Drawn once, by the bar's dropdown. */
function useViewsLoaded() {
  const who = useAuthStore((s) => (s.session && s.activeCompanyId ? `${s.session.user.id}|${s.activeCompanyId}` : ''))
  const ready = useMyViews((s) => s.ready), n = useMyViews((s) => s.views.length)
  useEffect(() => { if (!who) return; const t = window.setTimeout(() => void useMyViews.getState().load(who), 700); return () => window.clearTimeout(t) }, [who])
  useEffect(() => {
    if (!ready || !n) return
    const run = () => { if (!document.hidden) void useMyViews.getState().count() }
    const first = window.setTimeout(run, 4000), every = window.setInterval(run, 300_000) // after the page itself has its rows
    return () => { window.clearTimeout(first); window.clearInterval(every) }
  }, [ready, n])
}
export const openViewId = (state: unknown) => (state as { myView?: { id: string } } | null)?.myView?.id

/** "(7)": exact when it was counted this visit, else the number it had when it was last open, paler and said so. */
export function ViewNumber({ v }: { v: MyView }) {
  const live = useMyViews((s) => s.live[v.id])
  const n = live ?? v.last_count
  if (n === null || n === undefined) return null
  const old = live === undefined
  return <span className={`shrink-0 tabular-nums ${old ? 'opacity-60' : ''}`} title={old && v.counted_at ? `When last open, ${new Date(v.counted_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : undefined}>({n})</span>
}

/** My Views in the top bar, beside My to-do. */
export function MyViews() {
  useViewsLoaded()
  const { views, ready } = useMyViews()
  const kind = useCompanyKind(), { pathname, state } = useLocation()
  const [open, setOpen] = useState(false), [adding, setAdding] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), box)
  useEffect(() => { setOpen(false); setAdding(false) }, [pathname, state])
  useEffect(() => { if (open) void useMyViews.getState().count(true) }, [open])
  if (!ready || (kind === 'fedrex' && !isFxView(pathname))) return null
  const on = openViewId(state)
  return (
    <div ref={box} className="relative" data-testid="my-views">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="dialog" aria-expanded={open} aria-label="My Views" title="My Views"
        className={`td-btn relative rounded-btn p-2 text-text-2 transition-colors hover:bg-accent-tint ${open ? 'bg-accent-tint text-accent' : ''}`}><Star size={18} /></button>
      {open && (
        <div role="dialog" aria-label="My Views" className="td-panel absolute right-0 z-50 mt-2 w-[360px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-card border border-border bg-surface text-text shadow-[var(--sh)] max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 max-sm:w-auto">
          <div className="flex items-baseline justify-between border-b border-border px-4 py-3"><b className="text-[14px] font-semibold">My Views</b><span className="text-[12px] text-text-muted">Only you see these</span></div>
          {!views.length && !adding && <p className="px-4 py-4 text-[13.5px] text-text-muted">No saved views yet. Filter any list, then press Save view.</p>}
          <ul className="max-h-[50vh] overflow-y-auto py-1">
            {views.map((v, i) => <Row key={v.id} v={v} on={v.id === on} first={i === 0} last={i === views.length - 1} />)}
          </ul>
          {(kind === 'fedrex' || isListPage(pathname)) && <div className="border-t border-border p-3">
            {adding ? <SaveForm onDone={() => setAdding(false)} /> : <button type="button" className="ops-link text-[13px] font-medium" onClick={() => setAdding(true)}>Save this page as a view</button>}
          </div>}
        </div>
      )}
    </div>
  )
}

function Row({ v, on, first, last }: { v: MyView; on: boolean; first: boolean; last: boolean }) {
  const { rename, move, remove } = useMyViews.getState()
  const [mode, setMode] = useState<'' | 'name' | 'delete'>(''), [name, setName] = useState(v.name), [err, setErr] = useState('')
  const l = viewLink(v)
  const small = 'inline-flex h-8 w-8 items-center justify-center rounded-btn text-text-muted hover:bg-surface-head hover:text-text disabled:opacity-30'
  const put = async () => { if (!name.trim()) return; const why = name.trim() === v.name ? null : await rename(v.id, name); if (why) setErr(why); else setMode('') }
  if (mode === 'name') return (
    <li className="px-3 py-1.5">
      <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); void put() }}>
        <input autoFocus aria-label="View name" value={name} maxLength={60} onChange={(e) => { setName(e.target.value); setErr('') }} className="h-8 min-w-0 flex-1 rounded-input border border-accent bg-surface px-2 text-[14px] text-text outline-none" />
        <button type="submit" className={small} aria-label="Save the name"><Check size={15} /></button><button type="button" className={small} aria-label="Cancel" onClick={() => { setMode(''); setName(v.name); setErr('') }}><X size={15} /></button>
      </form>{err && <p role="alert" className="mt-1 text-[12.5px] text-danger">{err}</p>}
    </li>
  )
  if (mode === 'delete') return (
    <li className="flex items-center gap-2 px-4 py-2 text-[13.5px]"><span className="min-w-0 flex-1">Delete “{v.name}”?</span>
      <button type="button" className="ops-link font-medium text-danger" onClick={() => void remove(v.id).then((why) => { if (why) setErr(why) })}>Delete</button><button type="button" className="ops-link" onClick={() => setMode('')}>Keep</button>
      {err && <span role="alert" className="text-danger">{err}</span>}</li>
  )
  return (
    <li className={`group flex items-center gap-1 pr-2 ${on ? 'bg-accent-tint' : 'hover:bg-surface-head'}`}>
      <Link to={l.to} replace={false} state={l.state} aria-current={on ? 'page' : undefined} className={`flex min-w-0 flex-1 items-center gap-1.5 py-2.5 pl-4 text-[14px] ${on ? 'font-semibold text-accent' : 'text-text'}`}><span className="min-w-0 truncate" title={v.name}>{v.name}</span><ViewNumber v={v} /></Link>
      <span className="flex shrink-0 sm:opacity-0 sm:focus-within:opacity-100 sm:group-hover:opacity-100">
        <button type="button" className={small} disabled={first} aria-label={`Move ${v.name} up`} onClick={() => void move(v.id, -1)}><ArrowUp size={14} /></button>
        <button type="button" className={small} disabled={last} aria-label={`Move ${v.name} down`} onClick={() => void move(v.id, 1)}><ArrowDown size={14} /></button>
        <button type="button" className={small} aria-label={`Rename ${v.name}`} onClick={() => setMode('name')}><Pencil size={14} /></button>
        <button type="button" className={small} aria-label={`Delete ${v.name}`} onClick={() => setMode('delete')}><Trash2 size={14} /></button>
      </span>
    </li>
  )
}

/** The side menu's pinned group, above everything else. */
export function MyViewsRail({ onOpen }: { onOpen: () => void }) {
  const views = useMyViews((s) => s.views), { state } = useLocation(), on = openViewId(state)
  if (!views.length) return null
  return (
    <div data-testid="my-views-rail" className="mb-1">
      <div className="px-2.5 pb-1.5 pt-1 text-fs-caption font-semibold uppercase tracking-[0.08em] text-rail-caption">My Views</div>
      {views.map((v) => { const l = viewLink(v); return (
        <Link key={v.id} to={l.to} replace={false} state={l.state} onClick={onOpen} aria-current={on === v.id ? 'page' : undefined}
          className={`mb-0.5 flex items-center gap-[11px] rounded-card px-2.5 py-2 text-fs-body font-medium ${on === v.id ? 'bg-rail-active text-[color:var(--rail-text-active)]' : 'text-rail-text hover:bg-rail-active'}`}>
          <Star size={15} strokeWidth={1.7} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{v.name}</span><ViewNumber v={v} /></Link>) })}
    </div>
  )
}
