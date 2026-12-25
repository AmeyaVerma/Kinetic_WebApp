/**
 * My to-do (Ameya, 21 Dec): a private to-do list for every signed-in person. Table my_todos (SQL 2410); row level security lets a person
 * read and write only their own rows, so this store never filters by owner itself and there is no way to ask for anyone else's list.
 * Every change shows at once and is saved in the background; a failed save puts the list back and says so.
 * Live: the person's own other tabs and devices get changes over Supabase Realtime (the same policies apply there).
 */
import { create } from 'zustand'
import { supabase } from './supabaseClient'

export interface Todo {
  id: string
  title: string
  due_on: string | null
  starred: boolean
  done_at: string | null
  position: number
  created_at: string
  /** an item the ERP put there: 'weekly_check' opens the report in ref_id (SQL 3421) */
  kind?: string | null
  ref_id?: string | null
}

type Status = 'idle' | 'loading' | 'ready' | 'missing' | 'error'

interface TodoState {
  userId: string | null
  items: Todo[]
  status: Status
  message: string | null
  load: (userId: string) => Promise<void>
  reset: () => void
  add: (title: string, due_on?: string | null, starred?: boolean) => void
  toggle: (id: string) => void
  update: (id: string, patch: Partial<Pick<Todo, 'title' | 'due_on' | 'starred'>>) => void
  remove: (id: string) => Todo | null
  restore: (t: Todo) => void
  moveTo: (id: string, beforeId: string | null) => void
  clearDone: () => Todo[]
  restoreMany: (ts: Todo[]) => void
  applyRemote: (kind: 'INSERT' | 'UPDATE' | 'DELETE', row: Partial<Todo> & { id: string }) => void
  setMessage: (m: string | null) => void
}

/** kind and ref_id are sent back only when an item has them, so an undo keeps its buttons */
const madeBy = (t: Todo) => (t.kind ? { kind: t.kind, ref_id: t.ref_id ?? null } : {})
/** ids with a save still on its way: a live echo of an older save is not applied over a newer change made here */
const pending = new Map<string, number>()
const hold = (id: string) => pending.set(id, (pending.get(id) ?? 0) + 1)
const release = (id: string) => { const n = (pending.get(id) ?? 1) - 1; if (n <= 0) pending.delete(id); else pending.set(id, n) }

const isMissing = (e: { code?: string; message?: string } | null) => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /my_todos/.test(e.message ?? '') && /(does not exist|could not find|schema cache)/i.test(e.message ?? ''))
const plainError = (e: { message?: string } | null) => {
  const m = e?.message ?? ''
  if (/full \(1000 items\)/.test(m)) return 'Your list is full (1000 items). Clear some done items first.'
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Could not reach the server. Your change was not saved; check the connection and try again.'
  return 'That change was not saved. Please try again.'
}

export const byOrder = (a: Todo, b: Todo) => a.position - b.position || a.created_at.localeCompare(b.created_at)
const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`)

export const useMyTodos = create<TodoState>((set, get) => {
  /** saves a change; on failure puts back what was there before */
  const save = async (id: string, run: () => PromiseLike<{ error: { code?: string; message?: string } | null }>, undo: () => void) => {
    hold(id)
    try {
      const { error } = await run()
      if (error) { undo(); set({ message: plainError(error) }) }
    } catch (e) {
      undo(); set({ message: plainError(e as Error) })
    } finally { release(id) }
  }
  const replace = (t: Todo) => set((s) => ({ items: s.items.map((x) => (x.id === t.id ? t : x)) }))

  return {
    userId: null,
    items: [],
    status: 'idle',
    message: null,
    setMessage: (message) => set({ message }),
    reset: () => set({ userId: null, items: [], status: 'idle', message: null }),

    load: async (userId) => {
      if (get().userId !== userId) set({ userId, items: [], status: 'loading', message: null })
      else if (get().status !== 'ready') set({ status: 'loading' })
      const { data, error } = await supabase.from('my_todos').select('*').order('position', { ascending: true }).limit(1000)
      if (get().userId !== userId) return // signed out or switched person while loading
      if (error) { set({ status: isMissing(error) ? 'missing' : 'error' }); return }
      set({ items: ((data as Todo[]) ?? []).sort(byOrder), status: 'ready' })
    },

    add: (title, due_on = null, starred = false) => {
      const t = title.trim().slice(0, 300)
      if (!t) return
      const open = get().items.filter((x) => !x.done_at)
      const position = open.length ? Math.min(...open.map((x) => x.position)) - 1 : 0
      const row: Todo = { id: newId(), title: t, due_on, starred, done_at: null, position, created_at: new Date().toISOString() }
      set((s) => ({ items: [row, ...s.items] }))
      void save(row.id, () => supabase.from('my_todos').insert({ id: row.id, title: row.title, due_on, starred, position }), () => set((s) => ({ items: s.items.filter((x) => x.id !== row.id) })))
    },

    toggle: (id) => {
      const before = get().items.find((x) => x.id === id)
      if (!before) return
      const done_at = before.done_at ? null : new Date().toISOString()
      // ticked back: it goes to the top of the open list
      const open = get().items.filter((x) => !x.done_at && x.id !== id)
      const position = done_at ? before.position : open.length ? Math.min(...open.map((x) => x.position)) - 1 : 0
      replace({ ...before, done_at, position })
      void save(id, () => supabase.from('my_todos').update({ done_at, position }).eq('id', id), () => replace(before))
    },

    update: (id, patch) => {
      const before = get().items.find((x) => x.id === id)
      if (!before) return
      const p = { ...patch }
      if (p.title !== undefined) { p.title = p.title.trim().slice(0, 300); if (!p.title || p.title === before.title) delete p.title }
      if (!Object.keys(p).length) return
      replace({ ...before, ...p })
      void save(id, () => supabase.from('my_todos').update(p).eq('id', id), () => replace(before))
    },

    remove: (id) => {
      const before = get().items.find((x) => x.id === id) ?? null
      if (!before) return null
      set((s) => ({ items: s.items.filter((x) => x.id !== id) }))
      void save(id, () => supabase.from('my_todos').delete().eq('id', id), () => set((s) => ({ items: [...s.items, before].sort(byOrder) })))
      return before
    },

    restore: (t) => {
      if (get().items.some((x) => x.id === t.id)) return
      set((s) => ({ items: [...s.items, t].sort(byOrder) }))
      void save(t.id, () => supabase.from('my_todos').insert({ id: t.id, title: t.title, due_on: t.due_on, starred: t.starred, done_at: t.done_at, position: t.position, created_at: t.created_at, ...madeBy(t) }), () => set((s) => ({ items: s.items.filter((x) => x.id !== t.id) })))
    },

    clearDone: () => {
      const done = get().items.filter((x) => x.done_at)
      if (!done.length) return []
      const ids = done.map((x) => x.id)
      set((s) => ({ items: s.items.filter((x) => !x.done_at) }))
      ids.forEach(hold)
      void (async () => {
        try {
          const { error } = await supabase.from('my_todos').delete().in('id', ids)
          if (error) { set((s) => ({ items: [...s.items, ...done].sort(byOrder), message: plainError(error) })) }
        } catch (e) { set((s) => ({ items: [...s.items, ...done].sort(byOrder), message: plainError(e as Error) })) }
        finally { ids.forEach(release) }
      })()
      return done
    },

    restoreMany: (ts) => {
      const have = new Set(get().items.map((x) => x.id))
      const back = ts.filter((t) => !have.has(t.id))
      if (!back.length) return
      set((s) => ({ items: [...s.items, ...back].sort(byOrder) }))
      back.forEach((t) => hold(t.id))
      void (async () => {
        try {
          const { error } = await supabase.from('my_todos').insert(back.map((t) => ({ id: t.id, title: t.title, due_on: t.due_on, starred: t.starred, done_at: t.done_at, position: t.position, created_at: t.created_at, ...madeBy(t) })))
          if (error) set((s) => ({ items: s.items.filter((x) => !back.some((b) => b.id === x.id)), message: plainError(error) }))
        } catch (e) { set((s) => ({ items: s.items.filter((x) => !back.some((b) => b.id === x.id)), message: plainError(e as Error) })) }
        finally { back.forEach((t) => release(t.id)) }
      })()
    },

    /** drag or keyboard move inside the open list: the item takes a position between its new neighbours */
    moveTo: (id, beforeId) => {
      const before = get().items.find((x) => x.id === id)
      if (!before || before.done_at) return
      const open = get().items.filter((x) => !x.done_at && x.id !== id).sort(byOrder)
      const at = beforeId ? open.findIndex((x) => x.id === beforeId) : open.length
      if (at < 0) return
      const prev = open[at - 1]
      const next = open[at]
      const position = prev && next ? (prev.position + next.position) / 2 : prev ? prev.position + 1 : next ? next.position - 1 : 0
      if (position === before.position) return
      replace({ ...before, position })
      set((s) => ({ items: [...s.items].sort(byOrder) }))
      void save(id, () => supabase.from('my_todos').update({ position }).eq('id', id), () => { replace(before); set((s) => ({ items: [...s.items].sort(byOrder) })) })
    },

    applyRemote: (kind, row) => {
      if (pending.has(row.id)) return
      if (kind === 'DELETE') { set((s) => ({ items: s.items.filter((x) => x.id !== row.id) })); return }
      const full = row as Todo
      if (!full.title) return
      set((s) => {
        const has = s.items.some((x) => x.id === full.id)
        const items = has ? s.items.map((x) => (x.id === full.id ? { ...x, ...full } : x)) : [...s.items, full]
        return { items: items.sort(byOrder) }
      })
    },
  }
})

/** today in the person's own time, as YYYY-MM-DD */
export function localDay(offsetDays = 0): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** how a due day reads, and its tone */
export function dueLabel(due: string | null, done = false): { text: string; tone: 'late' | 'today' | 'soon' | 'later' } | null {
  if (!due) return null
  const today = localDay()
  const tomorrow = localDay(1)
  const d = new Date(`${due}T00:00:00`)
  const nice = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  if (due < today) return { text: done ? nice : `Overdue · ${nice}`, tone: done ? 'later' : 'late' }
  if (due === today) return { text: 'Today', tone: 'today' }
  if (due === tomorrow) return { text: 'Tomorrow', tone: 'soon' }
  const days = Math.round((d.getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000)
  if (days < 7) return { text: d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }), tone: 'soon' }
  return { text: nice, tone: 'later' }
}
