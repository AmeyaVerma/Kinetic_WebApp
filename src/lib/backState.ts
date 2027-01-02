import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'

/**
 * Siddharth (21 Dec): "if we go from a page, for example a specific view for a DSR, and then go into a booking from the DSR and press
 * back, it goes to the default page ... fix this, need continuity".
 *
 * Every step in the browser's history (an "entry") gets its own token, kept in this tab's sessionStorage. A screen keeps the view the
 * person was on (tab, chip, filters, search, sort, page, scroll) under the token of the entry it is showing. So:
 *  - Back or Forward to an entry puts the screen back exactly as it was left (same token);
 *  - a browser reload keeps it too (the entry and this tab's storage survive a reload);
 *  - opening the screen fresh from the menu or a link is a new entry, so it starts on the screen's own default (as before).
 *
 * The token belongs to the history position (react-router's `idx`), not to react-router's location key, because changing the address
 * with "replace" (a filter written into ?query) gives a new key but stays on the same entry.
 *
 * This replaces Ameya's 19 Dec rule that Back opened a page with every filter on All (lib/arrival.ts).
 */

type Nav = 'PUSH' | 'POP' | 'REPLACE'
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { length?: number; key?: (i: number) => string | null }
interface Book {
  /** react-router location key -> entry token */
  k: Record<string, string>
  /** history position -> entry token */
  i: Record<string, string>
  /** history position -> path shown there (for in-app Back links) */
  p: Record<string, string>
  /** entry token + path pairs already shown once (a second showing is a return) */
  v: string[]
  /** tokens oldest first, so old ones can be dropped */
  t: string[]
  /** entry token -> the step it was opened from, its path, its name in the browser tab, and whether it is a booking's short page (MD view) */
  c: Record<string, Step>
}
interface Step { f?: string; p: string; n?: string; g?: 1 }

const BOOK = 'sd.back.book.v1'
const VAL = 'sd.back.v1:'
const MAX_TOKENS = 200

function store(): Store | null {
  try { return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null } catch { return null }
}

let book: Book | null = null
function readBook(s: Store | null): Book {
  if (book) return book
  let b: Book = { k: {}, i: {}, p: {}, v: [], t: [], c: {} }
  try { const raw = s?.getItem(BOOK); if (raw) b = { ...b, ...(JSON.parse(raw) as Partial<Book>) } } catch { /* broken: start again */ }
  book = b
  return b
}
function saveBook(s: Store | null) {
  if (!s || !book) return
  try { s.setItem(BOOK, JSON.stringify(book)) } catch { /* full or private mode: kept in memory only */ }
}

let seq = 0
const newToken = () => `${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

/** Drops the oldest tokens and everything kept under them. */
function prune(s: Store | null, b: Book) {
  if (b.t.length <= MAX_TOKENS) return
  const gone = new Set(b.t.splice(0, b.t.length - MAX_TOKENS))
  for (const [k, t] of Object.entries(b.k)) if (gone.has(t)) delete b.k[k]
  for (const [i, t] of Object.entries(b.i)) if (gone.has(t)) { delete b.i[i]; delete b.p[i] }
  for (const t of gone) delete b.c[t]
  b.v = b.v.filter((x) => !gone.has(x.split('|')[0]))
  if (!s?.key || typeof s.length !== 'number') return
  const drop: string[] = []
  for (let n = 0; n < s.length; n++) { const key = s.key(n); if (key?.startsWith(VAL) && gone.has(key.slice(VAL.length).split('|')[0])) drop.push(key) }
  drop.forEach((key) => s.removeItem(key))
}

/** The first location of this page load: a typed address or a link from outside is a new entry even if its position was used before. */
let firstOfLoad = true
const LOAD_TYPE: string = (() => {
  try { return (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)?.type ?? 'navigate' } catch { return 'navigate' }
})()

/**
 * The entry token for a location. `idx` is the history position (window.history.state.idx).
 * Exported with its inputs so the test can drive it without a browser.
 */
export function tokenFor(key: string, nav: Nav, idx: number, s: Store | null = store(), loadType = LOAD_TYPE): string {
  const b = readBook(s)
  const known = b.k[key]
  if (known && !(firstOfLoad && loadType === 'navigate' && key === 'default')) { firstOfLoad = false; return known }
  // a replace stays on the same entry; Back or Forward to a position we know keeps its token; a new step (push) gets a new one
  const keep = (nav === 'REPLACE' || nav === 'POP') && !(firstOfLoad && loadType === 'navigate') ? b.i[String(idx)] : undefined
  firstOfLoad = false
  const t = keep ?? newToken()
  b.k[key] = t
  b.i[String(idx)] = t
  if (!keep) { b.t.push(t); prune(s, b) }
  saveBook(s)
  return t
}

let current = ''
let lastScope = ''
let returning = false

/**
 * Called by the shell on every render, before the page under it renders.
 * Returns the scope (entry token and path) the page's kept state lives under.
 */
export function trackEntry(key: string, nav: Nav, pathname: string, idx = historyIdx(), s: Store | null = store()): string {
  const before = lastScope.split('|')[0], token = tokenFor(key, nav, idx, s), scope = `${token}|${pathname}`
  if (scope !== lastScope) {
    const b = readBook(s)
    // opened from the page that was on screen; that stays true after a reload, and whatever other pages this tab showed later
    const step = b.c[token]
    if (!step) b.c[token] = { p: pathname, ...(nav === 'PUSH' && before && before !== token ? { f: before } : {}) }
    else if (step.p !== pathname) { step.p = pathname; delete step.n; delete step.g }
    returning = b.v.includes(scope)
    if (!returning) b.v.push(scope)
    if (b.v.length > MAX_TOKENS * 4) b.v.splice(0, b.v.length - MAX_TOKENS * 4)
    b.p[String(idx)] = pathname
    saveBook(s)
    lastScope = scope
  }
  current = scope
  return scope
}

export function historyIdx(): number {
  try { const i = (window.history.state as { idx?: unknown } | null)?.idx; return typeof i === 'number' ? i : 0 } catch { return 0 }
}

/** The scope of the entry now on screen ('' outside the app shell). */
export function currentScope(): string {
  return current
}

/** This entry was shown before (Back, Forward or a reload brought the person back to it). */
export function isReturning(): boolean {
  return returning
}

/** What the page on screen is called (the browser tab's title), for the Back button of the page opened from it. */
export function nameStep(name: string, s: Store | null = store()) {
  const b = readBook(s), step = b.c[current.split('|')[0]]
  if (!step || !name || step.n === name) return
  step.n = name; saveBook(s)
}

/** A booking's short page in the MD view: the same address as the full booking, but a page of its own for Back. */
export function markGlance(s: Store | null = store()) {
  const b = readBook(s), step = b.c[current.split('|')[0]]
  if (step && !step.g) { step.g = 1; saveBook(s) }
}

export interface Came { steps: number; path: string; name: string; glance: boolean }

/** The steps before the page on screen, nearest first. They stop where this tab's history with the app starts. */
function* stepsBefore(): Generator<Came & { now: Step }> {
  const b = readBook(store()), now = b.c[current.split('|')[0]]
  let at = now
  for (let n = 1; at?.f && n <= MAX_TOKENS; n++) {
    at = b.c[at.f]
    if (!at) return
    yield { steps: n, path: at.p, name: at.n ?? '', glance: !!at.g, now }
  }
}

/** The path shown one step back in this tab's history, if this app shows it. */
export function previousPath(): string | null {
  return stepBefore()?.path ?? null
}

/** The step before this one, be it the same page with another view open. */
export function stepBefore(): Came | null {
  for (const s of stepsBefore()) return s
  return null
}

/** Forms that are finished with once saved: Back from the record they made goes to where the form was opened from. */
const FORM = /\/(new|add|import)$/

/** The page the person came to this one from, passing over the steps made inside this page (a tab, an opened invoice). */
export function cameFrom(): Came | null {
  for (const s of stepsBefore()) {
    if (FORM.test(s.path)) continue
    if (s.path !== s.now.p || (s.glance && !s.now.g)) return s
  }
  return null
}

/** How many steps back `path` is, passing over the steps made inside the page on screen (a tab, an opened invoice). Null when another page is in between. */
export function stepsBackTo(path: string): number | null {
  for (const s of stepsBefore()) {
    if (s.path === path) return s.steps
    if (s.path !== s.now.p) return null
  }
  return null
}

/** Reads a value kept for an entry. */
export function entryGet<T>(name: string, scope = current, s: Store | null = store()): T | undefined {
  if (!scope || !name || !s) return undefined
  try { const raw = s.getItem(VAL + scope + '|' + name); return raw === null ? undefined : (JSON.parse(raw) as T) } catch { return undefined }
}

/** Keeps a value for an entry. */
export function entrySet(name: string, value: unknown, scope = current, s: Store | null = store()) {
  if (!scope || !name || !s) return
  try {
    if (value === undefined) s.removeItem(VAL + scope + '|' + name)
    else s.setItem(VAL + scope + '|' + name, JSON.stringify(value))
  } catch { /* full or private mode: not kept */ }
}

/** Everything a screen keeps for an entry, by name: what a saved view (lib/myViews.ts) remembers. */
export function entryAll(scope = current, s: Store | null = store()): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!scope || !s?.key || typeof s.length !== 'number') return out
  const head = VAL + scope + '|'
  for (let n = 0; n < s.length; n++) {
    const key = s.key(n)
    if (key?.startsWith(head)) { try { out[key.slice(head.length)] = JSON.parse(s.getItem(key) ?? 'null') } catch { /* broken: left out */ } }
  }
  return out
}

/** A saved view opened on a new entry: its values are put there before the screen renders, so the screen opens as if the person came back to it. */
export function seedEntry(values: Record<string, unknown>, scope = current, s: Store | null = store()): boolean {
  if (returning || !scope) return false // a reload or Back shows what was left, never the saved view again
  for (const [k, v] of Object.entries(values)) entrySet(k, v, scope, s)
  returning = true
  return true
}

/** The page of a scope is made afresh when a saved view opens over the same page, and when Back leaves it. */
const pageKeys = new Map<string, string>()
let lastKey = { scope: '', path: '', key: '' }
export function pageKey(scope: string, pathname: string, seeded: boolean): string {
  if (scope === lastKey.scope && !seeded) return lastKey.key
  const key = seeded ? scope : pageKeys.get(scope) ?? (lastKey.path === pathname ? lastKey.key : pathname)
  pageKeys.set(scope, key)
  lastKey = { scope, path: pathname, key }
  return key
}

/** The values on screen now, each able to write itself under another step. */
const onScreen = new Set<(scope: string) => void>()

/**
 * A step made inside the page (a tab, a list opened on the same address) leaves its parts standing, so what they hold is the view of
 * the new step too. The shell calls this once such a step is on screen; without it, coming back to that step from another page showed
 * the page's defaults.
 */
export function keepOnStep(scope: string, before: string) {
  if (scope !== before && scope.split('|')[1] === before.split('|')[1]) for (const keep of [...onScreen]) keep(scope)
}

/**
 * useState that comes back on Back, Forward and reload. Use it for what a person picked on a list screen (tab, chip, filter,
 * search, sort, page). An empty name makes it a plain useState.
 */
export function useBackState<T>(name: string, init: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const scope = useRef(currentScope()), latest = useRef<T>(undefined as T)
  const [value, setValue] = useState<T>(() => {
    const kept = name ? entryGet<T>(name, scope.current) : undefined
    return kept !== undefined ? kept : typeof init === 'function' ? (init as () => T)() : init
  })
  useEffect(() => {
    // written as soon as it is shown, so the screen comes back exactly as it was left
    latest.current = value
    if (name) entrySet(name, value, scope.current)
  }, [name, value])
  useEffect(() => {
    if (!name) return
    const keep = (to: string) => { scope.current = to; entrySet(name, latest.current, to) }
    onScreen.add(keep)
    return () => { onScreen.delete(keep) }
  }, [name])
  return [value, setValue]
}

/** True on the first render of a screen the person came back to (Back, Forward or reload), and only for that screen's life. */
export function useCameBack(): boolean {
  const [back] = useState(() => isReturning())
  return back
}

/** For tests: forget everything held in memory. */
export function _resetForTest() {
  pageKeys.clear(); lastKey = { scope: '', path: '', key: '' }
  book = null; current = ''; lastScope = ''; returning = false; firstOfLoad = true; onScreen.clear()
}
