import { useEffect, useLayoutEffect } from 'react'
import { entryGet, entrySet } from './backState'

/**
 * Siddharth (21 Dec, continuity on Back): the scroll position comes back with the view. Kept per history entry (lib/backState.ts):
 * the page's own scroll, and the scroll of each list that scrolls inside its own box (the shared table's `.sd-fit-list`, or any
 * element marked `data-back-scroll`). On Back, Forward or a reload the page waits for its rows to load and then scrolls back,
 * unless the person scrolls, taps or types first.
 */

const BOXES = '.sd-fit-list, [data-back-scroll]'
const NAME = '__scroll'
const GIVE_UP_MS = 6000

interface Kept { y: number; boxes?: Record<string, number> }

let liveScope = ''
let restoring: (() => void) | null = null

function boxList(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(BOXES))
}

function save(scope: string, patch: Partial<Kept>) {
  if (!scope) return
  const was = entryGet<Kept>(NAME, scope) ?? { y: 0 }
  entrySet(NAME, { ...was, ...patch, boxes: { ...(was.boxes ?? {}), ...(patch.boxes ?? {}) } }, scope)
}

/** The shell calls this with the entry scope now on screen and how the person got there. */
export function useBackScroll(scope: string, nav: 'PUSH' | 'POP' | 'REPLACE') {
  // the browser's own restore jumps before the rows are back; this one waits for them
  useEffect(() => {
    try { if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual' } catch { /* old browser */ }
  }, [])

  // remember the scroll of the entry on screen (one capture listener for the page and every inner list)
  useEffect(() => {
    let raf = 0
    const pending = new Map<EventTarget, true>()
    const flush = () => {
      raf = 0
      const scope = liveScope
      if (!scope || restoring) { pending.clear(); return }
      const boxes: Record<string, number> = {}
      let y: number | undefined
      const all = boxList()
      for (const t of pending.keys()) {
        if (t === document || t === document.documentElement || t === document.body || t === window) y = window.scrollY
        else if (t instanceof HTMLElement) { const i = all.indexOf(t); if (i >= 0) boxes[String(i)] = t.scrollTop }
      }
      pending.clear()
      save(scope, { ...(y !== undefined ? { y } : {}), boxes })
    }
    // written a moment after scrolling settles (not on every frame)
    const on = (e: Event) => {
      pending.set(e.target ?? document, true)
      if (!raf) raf = window.setTimeout(flush, 150)
    }
    window.addEventListener('scroll', on, { capture: true, passive: true })
    return () => { window.removeEventListener('scroll', on, { capture: true }); if (raf) window.clearTimeout(raf) }
  }, [])

  // after the new entry is on screen: Back, Forward or reload put the scroll back once the page is tall enough
  useLayoutEffect(() => {
    liveScope = scope
    restoring?.()
    if (nav !== 'POP') return
    const kept = entryGet<Kept>(NAME, scope)
    // the browser no longer jumps by itself (manual), so an entry left at the top opens at the top
    if (!kept?.y) window.scrollTo(0, 0)
    if (!kept || (!kept.y && !Object.values(kept.boxes ?? {}).some(Boolean))) return
    const start = Date.now()
    let raf = 0
    let done = false
    const doneBoxes = new Set<string>()
    const stop = () => {
      if (done) return
      done = true
      restoring = null
      if (raf) cancelAnimationFrame(raf)
      obs.disconnect()
      for (const ev of ['wheel', 'touchstart', 'keydown', 'mousedown'] as const) window.removeEventListener(ev, stop, true)
    }
    const step = () => {
      raf = 0
      if (done) return
      let pageOk = true
      if (kept.y) {
        const room = document.documentElement.scrollHeight - window.innerHeight
        window.scrollTo(0, Math.min(kept.y, Math.max(0, room)))
        pageOk = room >= kept.y - 2
      }
      const all = boxList()
      for (const [i, top] of Object.entries(kept.boxes ?? {})) {
        if (!top || doneBoxes.has(i)) continue
        const el = all[Number(i)]
        if (!el) continue
        el.scrollTop = top
        if (el.scrollHeight - el.clientHeight >= top - 2) doneBoxes.add(i)
      }
      const boxesOk = Object.entries(kept.boxes ?? {}).every(([i, top]) => !top || doneBoxes.has(i))
      if ((pageOk && boxesOk) || Date.now() - start > GIVE_UP_MS) stop()
    }
    const later = () => { if (!raf && !done) raf = requestAnimationFrame(step) }
    // rows arriving change the page: try again each time, until it fits or the person takes over
    const obs = new MutationObserver(later)
    obs.observe(document.body, { childList: true, subtree: true })
    for (const ev of ['wheel', 'touchstart', 'keydown', 'mousedown'] as const) window.addEventListener(ev, stop, true)
    restoring = stop
    const tick = window.setInterval(() => { if (done) window.clearInterval(tick); else later() }, 120)
    step()
    return () => { window.clearInterval(tick); stop() }
  }, [scope, nav])
}
