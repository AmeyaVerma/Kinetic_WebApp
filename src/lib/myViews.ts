/**
 * My Views (kr/003): the filters of any list, saved under a name by one person for themself. Table my_views (SQL 4000); row level security
 * gives each person their own rows only, so nothing here can show or share anyone else's.
 * A view is the page's address plus what the page keeps for Back (lib/backState.ts), so a new list needs no work of its own to be saved.
 */
import { create } from 'zustand'
import { supabase } from './supabaseClient'
import { entryAll } from './backState'
import { countView } from './viewCounts'

export interface MyView { id: string; name: string; path: string; search: string; kept: Record<string, unknown>; position: number; last_count: number | null; counted_at: string | null }
const COLS = 'id, name, path, search, kept, position, last_count, counted_at'

/** Not part of a view: how far down the page was, which page of the list, and whether a panel was folded. */
const NOT_KEPT = /^__|(^|[.\-_])(page|shown|showFilters|showLog|jump)$|^cols\./
export const keptNow = (all = entryAll()): Record<string, unknown> => Object.fromEntries(Object.entries(all).filter(([k]) => !NOT_KEPT.test(k)))
/** The address part, without one-off words that open a form or a record. */
export function searchNow(search = window.location.search): string {
  const p = new URLSearchParams(search)
  for (const k of ['new', 'party', 'fromEnquiry', 'newAgent', 'savedView', 'invoice', 'open']) p.delete(k)
  const s = p.toString()
  return s ? `?${s}` : ''
}
export const viewLink = (v: MyView) => ({ to: `${v.path}${v.search}`, state: { myView: { id: v.id, kept: v.kept } } })

interface State {
  who: string
  views: MyView[]
  /** false until the table answered; the screens show nothing of My Views before that, or when the database does not have it yet */
  ready: boolean
  /** counted this visit: exact now, not the number of the last time it was open */
  live: Record<string, number>
  load: (who: string) => Promise<void>
  save: (name: string, n: number | null) => Promise<string | null>
  rename: (id: string, name: string) => Promise<string | null>
  move: (id: string, by: -1 | 1) => Promise<void>
  remove: (id: string) => Promise<string | null>
  seen: (id: string, n: number) => void
  count: (force?: boolean) => Promise<void>
}
let countedAt = 0, counting = false
const told = (e: { code?: string; message: string } | null) => (!e ? null : e.code === '23505' ? 'You already have a view with that name.' : e.message)

export const useMyViews = create<State>((set, get) => ({
  who: '', views: [], ready: false, live: {},
  load: async (who) => {
    if (get().who !== who) { countedAt = 0; set({ who, views: [], ready: false, live: {} }) }
    const { data, error } = await supabase.from('my_views').select(COLS).order('position').order('created_at')
    if (get().who !== who) return // another person or company was opened meanwhile
    if (!error) set({ views: (data ?? []) as MyView[], ready: true })
  },
  save: async (name, n) => {
    const views = get().views
    const { data, error } = await supabase.from('my_views').insert({
      name: name.trim(), path: window.location.pathname, search: searchNow(), kept: keptNow(), position: Math.max(0, ...views.map((v) => v.position)) + 1,
      ...(n === null ? {} : { last_count: n, counted_at: new Date().toISOString() }),
    }).select(COLS).single()
    if (error) return told(error)
    const v = data as MyView
    set((s) => ({ views: [...s.views, v], live: n === null ? s.live : { ...s.live, [v.id]: n } }))
    return null
  },
  rename: async (id, name) => {
    const { error } = await supabase.from('my_views').update({ name: name.trim() }).eq('id', id)
    if (!error) set((s) => ({ views: s.views.map((v) => (v.id === id ? { ...v, name: name.trim() } : v)) }))
    return told(error)
  },
  move: async (id, by) => {
    const list = [...get().views], at = list.findIndex((v) => v.id === id), to = at + by
    if (at < 0 || to < 0 || to >= list.length) return
    ;[list[at], list[to]] = [list[to], list[at]]
    const next = list.map((v, i) => ({ ...v, position: i + 1 })), was = get().views
    set({ views: next })
    const res = await Promise.all(next.filter((v) => was.find((w) => w.id === v.id)?.position !== v.position).map((v) => supabase.from('my_views').update({ position: v.position }).eq('id', v.id)))
    if (res.some((r) => r.error)) await get().load(get().who)
  },
  remove: async (id) => {
    const { error } = await supabase.from('my_views').delete().eq('id', id)
    if (!error) set((s) => ({ views: s.views.filter((v) => v.id !== id) }))
    return told(error)
  },
  seen: (id, n) => {
    if (get().live[id] === n) return
    set((s) => ({ live: { ...s.live, [id]: n }, views: s.views.map((v) => (v.id === id ? { ...v, last_count: n } : v)) }))
    void supabase.from('my_views').update({ last_count: n, counted_at: new Date().toISOString() }).eq('id', id).then(() => undefined)
  },
  count: async (force = false) => {
    if (counting || (!force && Date.now() - countedAt < 120_000)) return
    counting = true
    const { who, views } = get()
    try {
      for (const v of views) {
        const n = await countView(v).catch(() => null)
        if (get().who !== who) return
        if (n !== null) get().seen(v.id, n)
      }
      countedAt = Date.now()
    } finally { counting = false }
  },
}))
