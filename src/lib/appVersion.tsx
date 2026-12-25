import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'

/**
 * Siddharth 154: the app notices a new deploy by itself.
 * - Every build writes /version.json with its own id (vite.config.ts) and bakes the same id into the code.
 * - The app checks that file every 5 minutes and when the tab is shown again. When the id differs, a new version is live:
 *   the next page change loads it (a full reload of the address being opened), and a small bar offers Reload now.
 * - A screen whose code file was replaced by a deploy ("Failed to fetch dynamically imported module") reloads once
 *   instead of showing an error. A guard stops a reload loop if the server itself is broken.
 *   Sweep 18 Dec: when the reload handler cancels Vite's preload error, the lazy screen gets no module and React fails with
 *   "reading 'default'"; that is the same deploy case, so it reloads too instead of showing as a page error.
 *   Test 20 Dec: Safari on an iPhone words the same error "undefined is not an object (evaluating 'e._result.default')", which the
 *   pattern missed, so an iPhone showed a page error after a deploy instead of reloading (client_errors, 19 Dec 19:40 UTC).
 */
declare const __APP_BUILD__: string
export const APP_BUILD: string = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev'

const RELOAD_KEY = 'app-chunk-reload-at'
const CHUNK_RE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError|Loading (CSS )?chunk [\w-]+ failed|is not a valid JavaScript MIME type|Cannot read properties of undefined \(reading 'default'\)|undefined is not an object \(evaluating '[\w$.]*\.default'\)/i

export const isChunkError = (e: unknown): boolean => CHUNK_RE.test(String((e as { message?: unknown } | null)?.message ?? e ?? ''))

/** Reloads the page, at most once in 30 seconds. Returns false when it just reloaded (so the error should show). */
export function reloadForNewVersion(): boolean {
  let last = 0
  try { last = Number(sessionStorage.getItem(RELOAD_KEY) || 0) } catch { /* private mode */ }
  if (Date.now() - last < 30_000) return false
  try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())) } catch { /* private mode */ }
  window.location.reload()
  return true
}

let stale = false
const subs = new Set<() => void>()
const setStale = () => { if (!stale) { stale = true; subs.forEach((f) => f()) } }

async function check() {
  if (APP_BUILD === 'dev' || stale || !navigator.onLine) return
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return
    const j = (await res.json()) as { build?: string }
    if (j.build && j.build !== APP_BUILD) setStale()
  } catch { /* offline or blocked: try again later */ }
}

let installed = false
export function installVersionWatch() {
  if (installed || typeof window === 'undefined') return
  installed = true
  // Vite fires this when a lazy screen's file is gone after a deploy.
  window.addEventListener('vite:preloadError', (e) => { if (reloadForNewVersion()) e.preventDefault() })
  window.addEventListener('unhandledrejection', (e) => { if (isChunkError(e.reason)) { setStale(); if (reloadForNewVersion()) e.preventDefault() } })
  window.setInterval(() => void check(), 5 * 60_000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void check() })
  window.setTimeout(() => void check(), 60_000)
}

const useStale = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => stale, () => false)

/** Inside the router: when a new version is live, the next page change loads it, and a small bar offers Reload now. */
export function NewVersionWatch() {
  const isStale = useStale()
  const { pathname } = useLocation()
  const first = useRef(pathname)
  useEffect(() => {
    if (pathname === first.current) return
    first.current = pathname
    if (stale) window.location.reload()
  }, [pathname])
  if (!isStale) return null
  return (
    <div role="status" className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-btn border border-border bg-surface px-4 py-2 text-xs text-text shadow-card">
      <span>A new version of the app is ready.</span>
      <button type="button" onClick={() => window.location.reload()} className="press rounded-btn bg-accent px-3 py-1 font-semibold text-accent-ink">Reload now</button>
    </div>
  )
}
