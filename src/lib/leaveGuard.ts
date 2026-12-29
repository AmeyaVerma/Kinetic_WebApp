import { useContext, useEffect, useId, useRef } from 'react'
import { UNSAFE_NavigationContext } from 'react-router-dom'
import { isAskingUnsaved } from './busyPage'

/**
 * One guard for everything typed and not saved. A form says it holds something (useLeaveGuard); the question then comes before a menu item, a link, a button or the
 * search opens another page, before the browser's Back, and (in the browser's own words) before a reload or closing the tab. One question at most, however many forms ask.
 */
export interface Guard {
  dirty: () => boolean
  text: () => string
  /** The form also goes when only the part of the address after "?" changes: by a link or Back ('links'), or by anything at all ('all'). Left out: moving within the page is free. */
  search?: 'links' | 'all' | ((a: At, b: At, how: How) => boolean)
  /** The form asks in its own window (the invoice: keep editing, save and leave, leave): it gets the step to take when the person wants to go. Left out: the browser's own box. */
  hold?: (go: () => void) => void
}
type How = 'link' | 'back' | 'app'
export interface At { path: string; search: string }
/** The form that asks before going from `a` to `b`, or null. Pure; tested in tests/ui/leave-guard.test.mjs. */
export function guardFor(guards: Iterable<Guard>, a: At, b: At, how: How): Guard | null {
  const page = a.path !== b.path
  // Back can land on the same address: opening a form can add a step of its own (the invoice), and going back over it closes the form. Only such a form is asked.
  const same = !page && a.search === b.search
  if (same && how !== 'back') return null
  for (const g of guards) if ((page || (!same && (g.search === 'all' || (g.search === 'links' && how !== 'app'))) || (typeof g.search === 'function' && g.search(a, b, how))) && g.dirty()) return g
  return null
}
/** The question itself. */
export const questionFor = (guards: Iterable<Guard>, a: At, b: At, how: How): string | null => guardFor(guards, a, b, how)?.text() ?? null
/** How far to step back when the person stays after pressing Back or Forward: the router numbers its pages. */
export const stepBack = (was: unknown, now: unknown): number => (typeof was === 'number' && typeof now === 'number' && was !== now ? was - now : 1)

const guards = new Map<string, Guard>()
let passUntil = 0
/** The person has just said yes to losing it (the company switch asks in its own words), or it was saved a moment ago and the next page opens: no question. */
export const letGo = (ms = 5000) => { passUntil = Date.now() + ms }
export const typedAndUnsaved = (): boolean => [...guards.values()].some((g) => g.dirty())

type To = string | { pathname?: string; search?: string }
type Nav = { push: (to: To, ...r: unknown[]) => void; replace: (to: To, ...r: unknown[]) => void }
const here = (): At => ({ path: window.location.pathname, search: window.location.search })
const target = (to: To): At => { const u = typeof to === 'string' ? new URL(to, window.location.href) : null; return u ? { path: u.pathname, search: u.search } : { path: (to as { pathname?: string }).pathname ?? window.location.pathname, search: (to as { search?: string }).search ?? '' } }
const mayGo = (a: At, b: At, how: How, go: () => void) => {
  const g = Date.now() < passUntil ? null : guardFor(guards.values(), a, b, how)
  if (g?.hold) { g.hold(go); return false }
  return !g || window.confirm(g.text())
}

let off: (() => void) | null = null
/** The window tells its listeners in the order they came, so this one has to be there before the router's own: main.tsx loads this file first. */
let onPop: ((e: PopStateEvent) => void) | null = null
if (typeof window !== 'undefined') window.addEventListener('popstate', (e) => onPop?.(e), true)
let nav: Nav | null = null
function install(n: Nav) {
  nav = n
  const push = n.push, replace = n.replace
  let at = here(), idx: unknown = window.history.state?.idx, returning = false
  const note = () => { at = here(); idx = window.history.state?.idx }
  n.push = (to, ...r) => { if (mayGo(here(), target(to), 'app', () => n.push(to, ...r))) { push(to, ...r); note() } }
  n.replace = (to, ...r) => { if (mayGo(here(), target(to), 'app', () => n.replace(to, ...r))) { replace(to, ...r); note() } }
  // before the router hears of it: when the person stays, the browser is put back where it was
  const pop = (e: PopStateEvent) => {
    if (returning) { returning = false; e.stopImmediatePropagation(); note(); return }
    if (idx === window.history.state?.idx && at.path === here().path && at.search === here().search) return // no step was taken
    const by = stepBack(idx, window.history.state?.idx)
    if (mayGo(at, here(), 'back', () => window.history.go(-by))) { note(); return }
    e.stopImmediatePropagation()
    returning = true
    window.history.go(by)
  }
  // a link to the same page with another address after "?": the router's push above does not ask for those
  const click = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!a || a.target === '_blank' || a.hasAttribute('download')) return
    const url = new URL(a.href, window.location.href)
    if (url.origin !== window.location.origin || url.pathname !== window.location.pathname) return
    if (!mayGo(here(), { path: url.pathname, search: url.search }, 'link', () => { if (a.isConnected) a.click(); else window.location.assign(a.href) })) { e.preventDefault(); e.stopPropagation() }
  }
  const unload = (e: BeforeUnloadEvent) => { if ((Date.now() >= passUntil || isAskingUnsaved()) && typedAndUnsaved()) { e.preventDefault(); e.returnValue = '' } }
  onPop = pop
  document.addEventListener('click', click, true)
  window.addEventListener('beforeunload', unload)
  off = () => {
    n.push = push; n.replace = replace
    document.removeEventListener('click', click, true)
    window.removeEventListener('beforeunload', unload)
    off = nav = onPop = null
  }
}

const CLOSE = 'Close without saving what you typed?'
/** A window with a form: closes at once when nothing was typed, asks first when something was. */
export const mayClose = (changed: boolean): boolean => !changed || window.confirm(CLOSE)

/** `dirty`: something typed here is not saved. A function is asked at the moment of leaving (for a form that keeps it in a ref). */
export function useLeaveGuard(dirty: boolean | (() => boolean), text = CLOSE, search?: Guard['search'], hold?: Guard['hold']) {
  const id = useId()
  const now = useRef({ dirty, text, hold })
  now.current = { dirty, text, hold }
  const router = useContext(UNSAFE_NavigationContext) as { navigator: Nav } | null
  const n = router?.navigator
  useEffect(() => {
    if (!n) return
    if (nav && nav !== n) off?.()
    if (!off) install(n)
    guards.set(id, { dirty: () => (typeof now.current.dirty === 'function' ? now.current.dirty() : now.current.dirty), text: () => now.current.text, search, ...(now.current.hold ? { hold: (go) => now.current.hold?.(go) } : {}) })
    return () => { guards.delete(id); if (!guards.size) off?.() }
  }, [n, id, search])
}
