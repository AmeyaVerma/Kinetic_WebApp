import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { ListChecks, GripVertical, Star, Trash2, CalendarDays, Lock, Pencil, Undo2, Plus, X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDismiss } from '../../lib/useDismiss'
import { reducedMotion } from '../ui/motion'
import { WeeklyTodoButtons } from './WeeklyTodoButtons'
import { MorningButton } from './MorningButton'
import { byOrder, dueLabel, localDay, useMyTodos, type Todo } from '../../lib/myTodos'

/**
 * My to-do (Ameya, 21 Dec): every signed-in person's own private list, beside the bell in the top bar (RKS, Fedrex and Kinetic).
 * Only the person sees it: the table's row level security (SQL 2410) gives each person their own rows and nobody else's, Admin included.
 * Animations (styles/my-todos.css): the panel grows out of its button, a tick draws itself with a small burst of colour and the line is
 * struck through before the item slides to Done, rows slide into place when the list changes (no jumps), and a full list ticked off gets
 * a small celebration. transform and opacity only; "Reduce animations" or the device setting turns all of it off.
 */

const motion = () => !reducedMotion()

/** Rows slide from where they were to where they now are whenever the list changes (FLIP). Positions are read with offsetTop, so scrolling does not count. */
function useFlip(list: React.RefObject<HTMLElement | null>, key: unknown) {
  const last = useRef(new Map<string, number>())
  const skip = useRef(false)
  useLayoutEffect(() => {
    const el = list.current
    if (!el) return
    const rows = Array.from(el.querySelectorAll<HTMLElement>(':scope > [data-flip]'))
    const next = new Map<string, number>()
    for (const r of rows) next.set(r.dataset.flip!, r.offsetTop)
    if (motion() && !skip.current) {
      for (const r of rows) {
        const was = last.current.get(r.dataset.flip!)
        const now = next.get(r.dataset.flip!)!
        if (was === undefined || was === now) continue
        r.style.transition = 'none'
        r.style.transform = `translateY(${was - now}px)`
        void r.offsetWidth
        r.style.transition = 'transform 260ms cubic-bezier(.2,.8,.2,1)'
        r.style.transform = ''
        const clear = () => { r.style.transition = ''; r.removeEventListener('transitionend', clear) }
        r.addEventListener('transitionend', clear)
      }
    }
    skip.current = false
    last.current = next
  }, [list, key])
  /** after a drag the rows already sit where they land: take that as the starting point so nothing slides */
  const settle = useCallback((spots: Map<string, number>) => { last.current = spots }, [])
  return settle
}

/** a short burst of coloured bits from the middle of an element (the tick, or the progress ring when the list is cleared) */
function burst(host: HTMLElement | null, count = 10, spread = 26) {
  if (!host || !motion()) return
  const colours = ['var(--accent)', 'var(--success, #16a34a)', 'var(--warning, #d97706)', '#8B5CF6', '#EC4899', '#0EA5E9']
  const box = document.createElement('span')
  box.className = 'td-burst'
  box.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < count; i++) {
    const a = (Math.PI * 2 * i) / count + Math.random() * 0.5
    const r = spread * (0.75 + Math.random() * 0.5)
    const bit = document.createElement('i')
    bit.style.setProperty('--dx', `${Math.cos(a) * r}px`)
    bit.style.setProperty('--dy', `${Math.sin(a) * r}px`)
    bit.style.setProperty('--rot', `${Math.round(Math.random() * 360)}deg`)
    bit.style.background = colours[i % colours.length]
    if (i % 3 === 0) bit.style.borderRadius = '9999px'
    box.appendChild(bit)
  }
  host.appendChild(box)
  window.setTimeout(() => box.remove(), 800)
}

/** the round tick box: fills, draws its tick and bursts when ticked */
function TickBox({ done, onToggle, label }: { done: boolean; onToggle: (el: HTMLElement) => void; label: string }) {
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <button ref={ref} type="button" role="checkbox" aria-checked={done} aria-label={label}
      onClick={() => onToggle(ref.current!)}
      className={`td-check ${done ? 'is-done' : ''}`}>
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path className="td-check-path" d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  )
}

const DUE_TONE: Record<string, string> = {
  late: 'bg-[color:var(--ers,#fdecec)] text-[color:var(--er,#b91c1c)]',
  today: 'bg-[color:var(--was,#fef3e2)] text-[color:var(--wa,#b45309)]',
  soon: 'bg-accent-tint text-accent',
  later: 'bg-surface-head text-text-2',
}

/** quick due-day choices: today, tomorrow, next Monday, a picked day, or none */
function DuePicker({ value, onPick, onClose }: { value: string | null; onPick: (d: string | null) => void; onClose?: () => void }) {
  const nextMonday = (() => { const d = new Date(); const add = ((8 - d.getDay()) % 7) || 7; return localDay(add) })()
  const chip = (label: string, d: string | null) => (
    <button key={label} type="button" onClick={() => { onPick(d); onClose?.() }}
      className={`td-chip rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${value === d ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text-2 hover:border-accent'}`}>{label}</button>
  )
  return (
    <div className="td-pop flex flex-wrap items-center gap-1.5">
      {chip('Today', localDay())}
      {chip('Tomorrow', localDay(1))}
      {chip('Next Monday', nextMonday)}
      <label className="flex items-center gap-1 rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-semibold text-text-2">
        <span className="sr-only">Pick a day</span>
        <input type="date" value={value ?? ''} onChange={(e) => { onPick(e.target.value || null); onClose?.() }} className="td-bare w-[7.5rem] bg-transparent text-[11px] text-text outline-none" />
      </label>
      {value && chip('No date', null)}
    </div>
  )
}

function Row({ t, index, total, onTick, onDelete, onMove, onDragStart, completing, reopening }: {
  t: Todo; index: number; total: number
  onTick: (t: Todo, el: HTMLElement) => void; onDelete: (t: Todo) => void
  onMove: (t: Todo, dir: -1 | 1) => void; onDragStart: ((t: Todo, e: ReactPointerEvent<HTMLElement>) => void) | null
  completing: boolean; reopening: boolean
}) {
  const update = useMyTodos((s) => s.update)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(t.title)
  const [dueOpen, setDueOpen] = useState(false)
  const done = !!t.done_at || completing
  const fromErp = t.kind === 'weekly_check' // its words are the report's own, so they are not edited
  const due = dueLabel(t.due_on, done)
  const commit = () => { update(t.id, { title: draft }); setEditing(false) }
  const key = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); commit() }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setDraft(t.title); setEditing(false) }
  }
  const handleKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowUp' && index > 0) { e.preventDefault(); onMove(t, -1) }
    if (e.key === 'ArrowDown' && index < total - 1) { e.preventDefault(); onMove(t, 1) }
  }
  return (
    <li data-flip={t.id} style={{ ['--td-i' as string]: Math.min(index, 12) }}
      className={`td-row group relative ${completing ? 'is-completing' : ''} ${reopening ? 'is-reopening' : ''} ${t.starred && !done ? 'is-starred' : ''}`}>
      <div className="flex items-start gap-2 px-3 py-2">
        {onDragStart
          ? <button type="button" aria-label={`Move "${t.title}". Use the up and down arrow keys, or drag.`} onPointerDown={(e) => onDragStart(t, e)} onKeyDown={handleKey}
              className="td-grip mt-0.5 shrink-0 cursor-grab touch-none rounded p-0.5 text-text-muted opacity-40 hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing sm:opacity-0 sm:group-hover:opacity-60"><GripVertical size={14} /></button>
          : <span className="w-[18px] shrink-0" aria-hidden="true" />}
        <TickBox done={done} label={done ? `Mark "${t.title}" as not done` : `Mark "${t.title}" as done`} onToggle={(el) => onTick(t, el)} />
        <div className="min-w-0 flex-1">
          {editing ? (
            <input autoFocus value={draft} maxLength={300} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={key} aria-label="Edit to-do"
              className="w-full rounded-input border border-accent bg-surface px-1.5 py-0.5 text-fs-body text-text outline-none" />
          ) : (
            <button type="button" onDoubleClick={() => { if (!done && !fromErp) { setDraft(t.title); setEditing(true) } }} title={done || fromErp ? undefined : 'Double-click to edit'}
              className={`td-title block w-full break-words text-left text-fs-body ${done ? 'is-struck text-text-muted' : 'text-text'}`}><span className="td-title-text">{t.title}</span></button>
          )}
          {(due || dueOpen) && !editing && (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {due && !dueOpen && <button type="button" disabled={done} onClick={() => setDueOpen(true)} className={`td-due rounded-full px-2 py-px text-[10.5px] font-semibold ${DUE_TONE[due.tone]}`}><CalendarDays size={10} className="mr-1 inline -translate-y-px" />{due.text}</button>}
              {dueOpen && <DuePicker value={t.due_on} onPick={(d) => update(t.id, { due_on: d })} onClose={() => setDueOpen(false)} />}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {!done && !editing && (
            <span className="flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
              {!fromErp && <button type="button" aria-label="Edit" onClick={() => { setDraft(t.title); setEditing(true) }} className="rounded-btn p-1 text-text-muted hover:bg-accent-tint hover:text-accent"><Pencil size={13} /></button>}
              {!fromErp && <button type="button" aria-label={dueOpen ? 'Close due day' : 'Set a due day'} onClick={() => setDueOpen((v) => !v)} className="rounded-btn p-1 text-text-muted hover:bg-accent-tint hover:text-accent">{dueOpen ? <X size={13} /> : <CalendarDays size={13} />}</button>}
            </span>
          )}
          {!done && (
            <button type="button" aria-label={t.starred ? 'Remove star' : 'Star as important'} aria-pressed={t.starred} onClick={() => update(t.id, { starred: !t.starred })}
              className={`td-star rounded-btn p-1 ${t.starred ? 'is-on text-[color:var(--wa,#d97706)]' : 'text-text-muted opacity-100 hover:text-[color:var(--wa,#d97706)] sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'}`}>
              <Star size={14} fill={t.starred ? 'currentColor' : 'none'} />
            </button>
          )}
          <button type="button" aria-label={`Delete "${t.title}"`} onClick={() => onDelete(t)}
            className="rounded-btn p-1 text-text-muted opacity-100 hover:bg-[color:var(--ers,#fdecec)] hover:text-[color:var(--er,#b91c1c)] sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"><Trash2 size={13} /></button>
        </div>
      </div>
      {fromErp && t.ref_id && <div className="-mt-1 pb-2.5 pl-[62px] pr-3 max-sm:pl-[72px]"><WeeklyTodoButtons id={t.ref_id} title={t.title} /></div>}
    </li>
  )
}

/** progress for today: ticked today out of (still open + ticked today) */
function Ring({ done, total, host }: { done: number; total: number; host: React.RefObject<HTMLSpanElement | null> }) {
  const r = 15
  const c = 2 * Math.PI * r
  const pct = total ? done / total : 0
  return (
    <span ref={host} className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center" title={`${done} of ${total} done today`}>
      <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" className="-rotate-90">
        <circle cx="20" cy="20" r={r} fill="none" stroke="var(--border)" strokeWidth="4" />
        <circle cx="20" cy="20" r={r} fill="none" stroke={pct >= 1 ? 'var(--success, #16a34a)' : 'var(--accent)'} strokeWidth="4" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} className="td-ring-arc" />
      </svg>
      <span className="absolute text-[10px] font-bold text-text">{Math.round(pct * 100)}%</span>
    </span>
  )
}

export function MyTodos() {
  const user = useCurrentUser()
  const { pathname } = useLocation()
  const { items, status, message, load, reset, add, toggle, remove, restore, moveTo, clearDone, restoreMany, applyRemote, setMessage } = useMyTodos()
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const [tab, setTab] = useState<'open' | 'done'>('open')
  const [text, setText] = useState('')
  const [newDue, setNewDue] = useState<string | null>(null)
  const [newStar, setNewStar] = useState(false)
  const [duePick, setDuePick] = useState(false)
  const [completing, setCompleting] = useState<Set<string>>(new Set())
  const [reopening, setReopening] = useState<Set<string>>(new Set())
  const [undo, setUndo] = useState<{ label: string; run: () => void; n: number } | null>(null)
  const [celebrate, setCelebrate] = useState(0)
  const [badgePop, setBadgePop] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const ring = useRef<HTMLSpanElement>(null)
  const undoTimer = useRef<number | undefined>(undefined)

  // load a little after the screen has drawn (the shell's own queries go first), and again when the person changes
  useEffect(() => {
    if (!user?.id) { reset(); return }
    const t = window.setTimeout(() => void load(user.id), 1200)
    return () => window.clearTimeout(t)
  }, [user?.id, load, reset])
  useEffect(() => { if (open && user?.id && status === 'error') void load(user.id) }, [open, status, user?.id, load])

  // live: the person's own changes from another tab or device
  useEffect(() => {
    if (!user?.id || status !== 'ready') return
    const ch = supabase.channel(`my-todos-${user.id}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'my_todos', filter: `user_id=eq.${user.id}` }, (p) => {
        const kind = p.eventType as 'INSERT' | 'UPDATE' | 'DELETE'
        const row = (kind === 'DELETE' ? p.old : p.new) as Todo
        if (row?.id) applyRemote(kind, row)
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'my_todos' }, (p) => { const id = (p.old as { id?: string })?.id; if (id) applyRemote('DELETE', { id }) })
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [user?.id, status, applyRemote])

  // closes on Escape, a click outside, or a new page; it shrinks back into its button first
  const close = useCallback(() => {
    if (!motion()) { setOpen(false); return }
    setClosing(true)
    window.setTimeout(() => { setOpen(false); setClosing(false) }, 150)
  }, [])
  useEffect(() => { setOpen(false); setClosing(false) }, [pathname])
  useDismiss(open && !closing, close, box)
  useEffect(() => { if (open && !closing) window.setTimeout(() => input.current?.focus({ preventScroll: true }), 60) }, [open, closing])

  const today = localDay()
  const openItems = useMemo(() => items.filter((t) => !t.done_at || completing.has(t.id)).sort(byOrder), [items, completing])
  const doneItems = useMemo(() => items.filter((t) => t.done_at && !completing.has(t.id) || reopening.has(t.id)).sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? '')), [items, completing, reopening])
  const openCount = items.filter((t) => !t.done_at).length
  const doneToday = items.filter((t) => t.done_at && new Date(t.done_at).toLocaleDateString('en-CA') === today).length
  const dueNow = items.filter((t) => !t.done_at && t.due_on && t.due_on <= today).length
  const shown = tab === 'open' ? openItems : doneItems

  // the count on the button pops when it changes
  const lastCount = useRef(openCount)
  useEffect(() => {
    if (lastCount.current === openCount) return
    lastCount.current = openCount
    if (!motion()) return
    setBadgePop(false)
    const r = requestAnimationFrame(() => setBadgePop(true))
    const t = window.setTimeout(() => setBadgePop(false), 360)
    return () => { cancelAnimationFrame(r); window.clearTimeout(t) }
  }, [openCount])

  const settle = useFlip(list, `${tab}|${shown.map((t) => t.id).join(',')}`)

  const showUndo = (label: string, run: () => void) => {
    window.clearTimeout(undoTimer.current)
    setUndo((u) => ({ label, run, n: (u?.n ?? 0) + 1 }))
    undoTimer.current = window.setTimeout(() => setUndo(null), 5000)
  }
  useEffect(() => () => window.clearTimeout(undoTimer.current), [])

  const submit = () => {
    if (!text.trim()) { input.current?.focus(); return }
    add(text, newDue, newStar)
    setText(''); setNewDue(null); setNewStar(false); setDuePick(false)
    if (tab !== 'open') setTab('open')
    if (list.current) list.current.scrollTop = 0
  }

  const tick = (t: Todo, el: HTMLElement) => {
    if (!t.done_at && !completing.has(t.id)) {
      const lastOne = openCount === 1
      toggle(t.id)
      if (!motion()) { if (lastOne) setCelebrate((n) => n + 1); return }
      burst(el)
      setCompleting((s) => new Set(s).add(t.id))
      window.setTimeout(() => {
        setCompleting((s) => { const n = new Set(s); n.delete(t.id); return n })
        if (lastOne) { setCelebrate((n) => n + 1); burst(ring.current, 18, 34) }
      }, 720)
    } else if (t.done_at) {
      toggle(t.id)
      if (!motion()) return
      setReopening((s) => new Set(s).add(t.id))
      window.setTimeout(() => setReopening((s) => { const n = new Set(s); n.delete(t.id); return n }), 420)
    }
  }
  const del = (t: Todo) => {
    const gone = remove(t.id)
    if (gone) showUndo('To-do deleted', () => restore(gone))
  }
  const clear = () => {
    const gone = clearDone()
    if (gone.length) showUndo(`${gone.length} done ${gone.length === 1 ? 'item' : 'items'} cleared`, () => restoreMany(gone))
  }
  const moveBy = (t: Todo, dir: -1 | 1) => {
    const ids = openItems.filter((x) => !completing.has(x.id)).map((x) => x.id)
    const i = ids.indexOf(t.id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= ids.length) return
    const rest = ids.filter((x) => x !== t.id)
    moveTo(t.id, rest[j] ?? null)
    window.setTimeout(() => (list.current?.querySelector(`[data-flip="${t.id}"] .td-grip`) as HTMLElement | null)?.focus(), 30)
  }

  // drag to reorder (mouse, pen or finger on the grip): the row follows the pointer and the others make room
  const drag = useRef<{ id: string; startY: number; tops: { id: string; top: number; h: number }[]; from: number; to: number; el: HTMLElement } | null>(null)
  const onDragStart = (t: Todo, e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !list.current) return
    const rows = Array.from(list.current.querySelectorAll<HTMLElement>(':scope > [data-flip]'))
    const tops = rows.map((r) => ({ id: r.dataset.flip!, top: r.offsetTop, h: r.offsetHeight }))
    const from = tops.findIndex((x) => x.id === t.id)
    const el = rows[from]
    if (!el) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { id: t.id, startY: e.clientY, tops, from, to: from, el }
    el.classList.add('is-dragging')
    const move = (ev: PointerEvent) => {
      const d = drag.current
      if (!d || !list.current) return
      // scroll the list when the row is pulled to its top or bottom edge
      const lb = list.current.getBoundingClientRect()
      if (ev.clientY < lb.top + 24) list.current.scrollTop -= 8
      else if (ev.clientY > lb.bottom - 24) list.current.scrollTop += 8
      const dy = ev.clientY - d.startY
      const me = d.tops[d.from]
      d.el.style.transform = `translateY(${dy}px) scale(1.02)`
      const mid = me.top + dy + me.h / 2
      let to = d.from
      for (let i = 0; i < d.tops.length; i++) {
        if (i === d.from) continue
        const c = d.tops[i].top + d.tops[i].h / 2
        if (i < d.from && mid < c) { to = Math.min(to, i) }
        if (i > d.from && mid > c) { to = Math.max(to, i) }
      }
      d.to = to
      rows.forEach((r, i) => {
        if (i === d.from) return
        const shift = d.from < to && i > d.from && i <= to ? -me.h : d.from > to && i < d.from && i >= to ? me.h : 0
        r.style.transition = motion() ? 'transform 160ms ease' : ''
        r.style.transform = shift ? `translateY(${shift}px)` : ''
      })
    }
    const up = () => {
      const d = drag.current
      drag.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (!d) return
      d.el.classList.remove('is-dragging')
      // where every row sits on screen now, so the reorder does not slide anything again
      const spots = new Map<string, number>()
      rows.forEach((r) => { const m = /translateY\((-?[\d.]+)px\)/.exec(r.style.transform); spots.set(r.dataset.flip!, r.offsetTop + (m ? Number(m[1]) : 0)) })
      rows.forEach((r) => { r.style.transition = ''; r.style.transform = '' })
      if (d.to === d.from) return
      const ids = d.tops.map((x) => x.id).filter((x) => x !== d.id)
      const before = ids[d.to] ?? null
      // land the dragged row exactly where it was let go; the slide from there to its slot is short
      settle(spots)
      moveTo(d.id, before)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  if (!user) return null
  const ready = status === 'ready'
  const allDone = ready && tab === 'open' && openItems.length === 0 && items.length > 0

  return (
    <div ref={box} className="relative">
      <button type="button" data-testid="my-todos-button" aria-haspopup="dialog" aria-expanded={open}
        aria-label={`My to-do${openCount ? `, ${openCount} open${dueNow ? `, ${dueNow} due today or overdue` : ''}` : ''}`}
        onClick={() => (open ? close() : setOpen(true))}
        className={`td-btn relative rounded-btn p-2 text-text-2 transition-colors hover:bg-accent-tint ${open ? 'bg-accent-tint text-accent' : ''}`}>
        <ListChecks size={18} />
        {ready && openCount > 0 && (
          <span className={`absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white ${dueNow ? 'bg-[color:var(--wa,#d97706)]' : 'bg-accent'} ${badgePop ? 'td-badge-pop' : ''}`}>{openCount > 99 ? '99+' : openCount}</span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="My to-do" data-testid="my-todos-panel"
          className={`td-panel absolute right-0 z-50 mt-2 w-[440px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-card border border-border bg-surface shadow-[var(--sh)] max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 max-sm:w-auto ${closing ? 'is-closing' : ''}`}>
          {/* header: title, privacy line and today's progress */}
          <div className="td-head flex items-center gap-3 border-b border-border px-4 py-3">
            {ready && (openItems.length + doneToday > 0) ? <Ring done={doneToday} total={openCount + doneToday} host={ring} /> : <span ref={ring} className="td-head-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent-tint text-accent"><ListChecks size={18} /></span>}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-text">My to-do</p>
              <p className="flex items-center gap-1 text-[11px] text-text-muted"><Lock size={10} /> Only you can see this list{ready && doneToday > 0 ? ` · ${doneToday} done today` : ''}</p>
            </div>
            <button type="button" aria-label="Close" onClick={close} className="rounded-btn p-1.5 text-text-muted hover:bg-accent-tint"><X size={14} /></button>
          </div>

          {/* M1: only for the one person the morning summary is made for */}
          <MorningButton onOpen={close} />

          {status === 'missing' && <p className="px-4 py-10 text-center text-fs-body text-text-muted">Your to-do list starts once SQL 2410 is run on the database.</p>}
          {status === 'error' && <p className="px-4 py-10 text-center text-fs-body text-text-muted">Your list could not be loaded. <button type="button" className="font-semibold text-accent" onClick={() => user && void load(user.id)}>Try again</button></p>}
          {(status === 'loading' || status === 'idle') && (
            <ul className="space-y-2 px-4 py-4" aria-label="Loading">{[0, 1, 2].map((i) => <li key={i} className="shimmer h-8 rounded-btn" />)}</ul>
          )}

          {ready && (
            <>
              {/* add a to-do */}
              <form className="border-b border-border px-3 py-2.5" onSubmit={(e) => { e.preventDefault(); submit() }}>
                <div className="td-add flex items-center gap-1.5 rounded-btn border border-border bg-surface px-2 focus-within:border-accent">
                  <Plus size={15} className="shrink-0 text-text-muted" />
                  <input ref={input} value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder="Add a to-do and press Enter" aria-label="New to-do"
                    className="td-bare min-w-0 flex-1 bg-transparent py-2 text-fs-body text-text outline-none placeholder:text-text-muted" />
                  <button type="button" aria-label={newStar ? 'Remove star' : 'Star as important'} aria-pressed={newStar} onClick={() => setNewStar((v) => !v)}
                    className={`td-star rounded-btn p-1 ${newStar ? 'is-on text-[color:var(--wa,#d97706)]' : 'text-text-muted hover:text-[color:var(--wa,#d97706)]'}`}><Star size={14} fill={newStar ? 'currentColor' : 'none'} /></button>
                  <button type="button" aria-label="Set a due day" aria-expanded={duePick} onClick={() => setDuePick((v) => !v)}
                    className={`flex items-center gap-1 rounded-btn p-1 text-[11px] font-semibold ${newDue ? 'text-accent' : 'text-text-muted hover:text-accent'}`}><CalendarDays size={14} />{newDue && dueLabel(newDue)?.text}</button>
                  <button type="submit" disabled={!text.trim()} className="td-add-btn rounded-btn bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink transition-opacity disabled:opacity-40">Add</button>
                </div>
                {duePick && <div className="mt-2"><DuePicker value={newDue} onPick={setNewDue} onClose={() => setDuePick(false)} /></div>}
              </form>

              {/* To do / Done, with a sliding underline */}
              <div className="relative flex items-center gap-1 border-b border-border px-3" role="tablist">
                {([['open', 'To do', openCount], ['done', 'Done', items.length - openCount]] as const).map(([k, label, n]) => (
                  <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                    className={`relative px-3 py-2.5 text-fs-body font-medium ${tab === k ? 'text-text' : 'text-text-muted hover:text-text'}`}>
                    {label}{n > 0 && <span className="ml-1.5 rounded-chip bg-accent-tint px-1.5 text-fs-caption font-semibold text-accent">{n > 99 ? '99+' : n}</span>}
                    {tab === k && <span className="td-tab-line absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" />}
                  </button>
                ))}
                {tab === 'done' && doneItems.length > 0 && <button type="button" onClick={clear} className="ml-auto rounded-btn px-2 py-1 text-[11px] font-semibold text-text-muted hover:bg-accent-tint hover:text-accent">Clear done</button>}
              </div>

              <ul ref={list} key={tab} className="td-list relative max-h-[min(55vh,460px)] overflow-y-auto overscroll-contain py-1">
                {shown.map((t, i) => (
                  <Row key={t.id} t={t} index={i} total={shown.length} completing={completing.has(t.id)} reopening={reopening.has(t.id)}
                    onTick={tick} onDelete={del} onMove={moveBy} onDragStart={tab === 'open' && !t.done_at ? onDragStart : null} />
                ))}
              </ul>
              {tab === 'open' && openItems.length === 0 && (
                allDone ? (
                  <div key={`done-${celebrate}`} className="td-empty td-celebrate px-4 pb-8 pt-4 text-center">
                    <svg className="td-trophy mx-auto" width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
                      <circle cx="28" cy="28" r="24" fill="var(--accent-tint)" />
                      <path className="td-big-tick" d="M17 29l7.5 7L39 21" fill="none" stroke="var(--success, #16a34a)" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <p className="mt-3 text-fs-body font-semibold text-text">All done. Nice work!</p>
                    <p className="mt-0.5 text-fs-caption text-text-muted">Everything on your list is ticked off.</p>
                  </div>
                ) : (
                  <div className="td-empty px-4 pb-8 pt-4 text-center">
                    <svg className="td-float mx-auto" width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
                      <rect x="12" y="8" width="32" height="40" rx="6" fill="var(--accent-tint)" stroke="var(--accent)" strokeWidth="2" />
                      <path d="M19 21h18M19 29h18M19 37h11" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" opacity=".55" />
                      <circle className="td-spark" cx="44" cy="12" r="3" fill="var(--warning, #d97706)" />
                    </svg>
                    <p className="mt-3 text-fs-body font-semibold text-text">Nothing on your list yet</p>
                    <p className="mt-0.5 text-fs-caption text-text-muted">Add your first to-do above. Only you will see it.</p>
                  </div>
                )
              )}
              {tab === 'done' && doneItems.length === 0 && <p className="td-empty px-4 py-8 text-center text-fs-body text-text-muted">Ticked items show here.</p>}
              {tab === 'open' && openItems.length > 1 && <p className="border-t border-border px-4 py-1.5 text-[10.5px] text-text-muted">Drag <GripVertical size={10} className="inline" /> to reorder · double-click a to-do to edit it</p>}
            </>
          )}

          {/* a save that failed, or Undo after a delete (a bar that empties over 5 seconds) */}
          {message && (
            <div role="alert" className="td-toast flex items-center gap-2 border-t border-border bg-[color:var(--ers,#fdecec)] px-4 py-2 text-[12px] text-[color:var(--er,#b91c1c)]">
              <span className="flex-1">{message}</span>
              <button type="button" aria-label="Dismiss" onClick={() => setMessage(null)}><X size={13} /></button>
            </div>
          )}
          {undo && (
            <div key={undo.n} className="td-toast relative flex items-center gap-2 overflow-hidden border-t border-border bg-surface-head px-4 py-2 text-[12px] text-text" aria-live="polite">
              <span className="flex-1">{undo.label}</span>
              <button type="button" onClick={() => { undo.run(); setUndo(null); window.clearTimeout(undoTimer.current) }} className="flex items-center gap-1 rounded-btn px-2 py-0.5 font-semibold text-accent hover:bg-accent-tint"><Undo2 size={13} /> Undo</button>
              <span className="td-undo-timer absolute inset-x-0 bottom-0 h-0.5 bg-accent" aria-hidden="true" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
