import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { guarded, mayRefresh, newPage, pageState, typedHere, watchPage, windowOpen } from './busyPage'

/**
 * Siddharth 154: the app notices a new deploy by itself.
 * - Every build writes /version.json with its own id (vite.config.ts) and bakes the same id into the code.
 * - The app checks that file every 5 minutes and when the tab is shown again. When the id differs, a new version is live.
 * F198 (25 Dec): a new version never interrupts anyone. A quiet bar says "New version ready" with a Refresh button. The page refreshes by itself only when
 *   nobody has touched it for 5 minutes, no save is on its way, nothing typed or chosen is unsaved and no window is open (lib/busyPage.ts). Until then
 *   changing pages does not reload, and a background download that fails does not either.
 * - The files of the last day's versions stay on the site (scripts/keepOldAssets.ts), so an open screen keeps working. If a screen's file is missing all
 *   the same, that place on the page shows "New version ready" with Refresh instead of an error.
 *   Browsers word that failure differently, Safari on an iPhone too ("undefined is not an object (evaluating 'e._result.default')").
 */
declare const __APP_BUILD__: string
export const APP_BUILD: string = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev'

const REFRESHED_KEY = 'app-refreshed-for'
const CHUNK_RE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError|Loading (CSS )?chunk [\w-]+ failed|is not a valid JavaScript MIME type|Cannot read properties of undefined \(reading 'default'\)|undefined is not an object \(evaluating '[\w$.]*\.default'\)/i

export const isChunkError = (e: unknown): boolean => CHUNK_RE.test(String((e as { message?: unknown } | null)?.message ?? e ?? ''))

let stale = false
const subs = new Set<() => void>()
const setStale = () => { if (!stale) { stale = true; subs.forEach((f) => f()) } }

let live = '' // the build id the site has now

/** Asks the site which version is live. True when it is a newer one than this page. */
export async function checkVersion(): Promise<boolean> {
  if (APP_BUILD === 'dev' || !navigator.onLine) return stale
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return stale
    const j = (await res.json()) as { build?: string }
    if (j.build) { live = j.build; if (j.build !== APP_BUILD) setStale() }
  } catch { /* offline or blocked: try again later */ }
  return stale
}

/** The page is idle: ask the site once more (it must answer, or the page would be left blank), look again, then refresh. Once per version in a tab, so never in a loop. */
async function refreshIfIdle() {
  if (!stale || !navigator.onLine || !mayRefresh(pageState())) return
  live = ''
  await checkVersion()
  if (!live || live === APP_BUILD || !mayRefresh(pageState())) return
  try {
    if (sessionStorage.getItem(REFRESHED_KEY) === live) return
    sessionStorage.setItem(REFRESHED_KEY, live)
  } catch { return /* private mode: only the button */ }
  window.location.reload()
}

let installed = false
export function installVersionWatch() {
  if (installed || typeof window === 'undefined') return
  installed = true
  watchPage()
  // Vite fires this when a screen's file could not be fetched, also for one only fetched ahead: a new version, or the connection. Never a reason to reload by itself.
  window.addEventListener('vite:preloadError', () => { void checkVersion() })
  window.addEventListener('unhandledrejection', (e) => { if (isChunkError(e.reason)) { e.preventDefault(); void checkVersion() } })
  window.setInterval(() => { if (!stale) void checkVersion() }, 5 * 60_000)
  window.setInterval(() => void refreshIfIdle(), 30_000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !stale) void checkVersion() })
  window.setTimeout(() => void checkVersion(), 60_000)
}

const useStale = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => stale, () => false)
const refresh = () => window.location.reload()
const REFRESH_BTN = 'press min-h-8 rounded-btn bg-accent px-3 font-semibold text-accent-ink max-md:min-h-10'

/** Inside the router: the quiet bar while a new version waits. */
export function NewVersionWatch() {
  const isStale = useStale()
  const { pathname } = useLocation()
  const [ask, setAsk] = useState(false)
  // a window over the page, or a form with its own Save bar and unsaved changes, keeps its buttons free: the bar waits
  const [covered, setCovered] = useState(false)
  useEffect(() => { newPage(); setAsk(false) }, [pathname])
  useEffect(() => {
    if (!isStale) return
    const look = () => setCovered(windowOpen() || guarded())
    look()
    const t = window.setInterval(look, 1000)
    return () => window.clearInterval(t)
  }, [isStale])
  if (!isStale || covered) return null
  return (
    <div role="status" data-testid="new-version" className="fixed bottom-4 left-1/2 z-[60] max-md:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] flex w-max max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-3 rounded-btn border border-border bg-surface py-1.5 pl-4 pr-1.5 text-fs-table text-text shadow-card print:hidden">
      <span>{ask ? 'What you entered here may not be saved.' : 'New version ready'}</span>
      {ask && <button type="button" onClick={() => setAsk(false)} className="press min-h-8 rounded-btn px-2 font-semibold text-link max-md:min-h-10">Not now</button>}
      <button type="button" onClick={() => { if (!ask && typedHere()) setAsk(true); else refresh() }} className={REFRESH_BTN}>{ask ? 'Refresh anyway' : 'Refresh'}</button>
    </div>
  )
}

/**
 * kr/112 (siddharth, 30 Dec): the quiet bar waits while a window is open, so a New booking window opened before a release kept the old form and was
 * refused for a field it did not show. The window says so itself: one button keeps the draft, refreshes and opens the same draft in the new form.
 * `save` keeps the form and gives the draft's id, or null when it could not be kept (then nothing is refreshed).
 */
export function OldFormNote({ save }: { save: () => Promise<string | null> }) {
  const isStale = useStale()
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  useEffect(() => { void checkVersion() }, [])
  if (!isStale) return null
  const go = async () => {
    setBusy(true); setFailed(false)
    const id = await save().catch(() => null)
    if (!id) { setBusy(false); setFailed(true); return }
    const u = new URL(window.location.href)
    u.searchParams.set('draft', id)
    window.location.assign(u.toString())
  }
  return (
    <div role="alert" data-testid="old-form" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface-2 px-4 py-3">
      <p className="min-w-0 flex-1 basis-60 text-[13px] text-text"><b>This form has been updated.</b> {failed ? 'The draft could not be kept, so nothing was refreshed. Try again.' : 'Refresh to get the new fields. What you filled in is kept.'}</p>
      <button type="button" disabled={busy} onClick={() => void go()} className={`${REFRESH_BTN} text-[13px]`}>{busy ? 'Saving' : 'Save and refresh'}</button>
    </div>
  )
}

/** In place of a screen whose file could not be loaded (ErrorBoundary). */
export function ScreenNotLoaded() {
  const isStale = useStale()
  useEffect(() => { void checkVersion() }, [])
  return (
    <div role="alert" className="rounded-card border border-border bg-surface p-5">
      <p className="text-sm font-semibold text-heading">{isStale ? 'New version ready' : 'This screen could not be loaded'}</p>
      <p className="mt-1 text-xs text-muted">{isStale ? 'Refresh to open this screen.' : 'Check the internet connection, then refresh.'}</p>
      <button type="button" onClick={refresh} className={`${REFRESH_BTN} mt-3 text-fs-table`}>Refresh</button>
    </div>
  )
}
