/**
 * RKS motion kit, the parts that need a little script (Siddharth's 60 animations, 20 Dec). CSS is in src/styles/motion.css.
 * RKS and Fedrex (20 Dec, his ask: same animations in Fedrex). Nothing for Kinetic or when "Reduce motion" is on.
 */
import { flushSync } from 'react-dom'
import { reducedMotion } from '../components/ui/motion'

export function motionOn(): boolean {
  if (typeof document === 'undefined') return false
  return ['rks', 'fedrex', 'kinetic'].includes(document.documentElement.getAttribute('data-tenant') ?? '') && !reducedMotion()
}

/** Restart a CSS animation class on an element (pop, shake, flash...). */
export function replay(el: Element | null | undefined, cls: string, ms = 1300) {
  if (!el || !motionOn()) return
  el.classList.remove(cls)
  void (el as HTMLElement).offsetWidth
  el.classList.add(cls)
  window.setTimeout(() => el.classList.remove(cls), ms)
}

/** 18: a row or card just saved or added gets a light blue tint that fades. */
export function flashRow(el: Element | null | undefined) {
  const row = el?.closest?.('tr, .ops-row, .bk-card, .ops-card, li')
  if (row && !row.closest('[role="dialog"]')) replay(row, 'm-flash', 1300)
}

/** 23: a field that saved by itself: a green ring that fades. */
export function fieldSaved(el: Element | null | undefined) {
  if (!el || !motionOn()) return
  const host = (el.parentElement ?? el) as HTMLElement
  host.classList.add('m-saved')
  const ring = document.createElement('span')
  ring.className = 'm-saved-ring'
  ring.setAttribute('aria-hidden', 'true')
  host.appendChild(ring)
  window.setTimeout(() => ring.remove(), 850)
}

const TICK_SVG = '<svg class="m-tick" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" style="vertical-align:-2px;margin-right:4px"><path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/**
 * 15: after a save the button shows a tick for a moment, then its own label again. The tick is laid over the label and the label is
 * hidden by CSS (button[data-m-saved]). The button's own content belongs to React and is never replaced: replacing it left React
 * holding nodes that were no longer on the page, and the next change to the button then broke the whole tab ("removeChild").
 */
export function buttonSaved(btn: HTMLElement | null | undefined) {
  if (!btn || !motionOn() || !btn.isConnected || btn.dataset.mSaved) return
  const now = getComputedStyle(btn), moved = now.position === 'static'
  const cover = document.createElement('span')
  cover.className = 'm-btn-saved'
  cover.setAttribute('aria-hidden', 'true')
  cover.style.color = now.color
  cover.innerHTML = btn.getBoundingClientRect().width >= 70 ? `${TICK_SVG}Saved` : TICK_SVG
  if (moved) btn.style.position = 'relative'
  btn.dataset.mSaved = '1'
  btn.appendChild(cover)
  window.setTimeout(() => {
    cover.remove()
    if (moved) btn.style.position = ''
    delete btn.dataset.mSaved
  }, 650)
}

/** Called by saveFeedback when a press saved: 15 tick on the button, 18 tint on its row. */
export function onSaved(btn: HTMLElement) {
  if (!motionOn()) return
  flashRow(btn)
  // only on a button with plain content, where a tick over the label reads well
  if (btn.matches('button') && btn.children.length <= 2) buttonSaved(btn)
}

/** 6: light and dark cross-fade. Runs `apply` inside a view transition where the browser has one. */
export function withThemeFade(apply: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => { finished?: Promise<unknown> } }
  const root = document.documentElement
  // Fedrex (Siddharth 20 Dec: "the transition from light mode to dark mode is very rusty, smoothen it out"): during the switch
  // nothing runs its own colour transition (links, buttons, cards and the top bar each faded on their own timer after the
  // cross-fade, so the page changed in pieces). The whole page changes as one picture instead.
  const fx = ['fedrex', 'kinetic'].includes(root.getAttribute('data-tenant') ?? '') // Kinetic too (21 Dec)
  if (fx) root.classList.add('fx-theme-swap')
  const done = () => { if (fx) requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('fx-theme-swap'))) }
  if (!motionOn() || !d.startViewTransition) { apply(); done(); return }
  const vt = d.startViewTransition(() => apply())
  if (vt?.finished) vt.finished.then(done, done)
  else window.setTimeout(done, 500)
}

/**
 * siddharth, 30 Dec: "make dark mode flow from the switch", all three companies: the new colours spread out of the pressed button in a
 * growing circle, to dark and to light alike. "Reduce motion" and a browser without view transitions keep withThemeFade.
 */
export function withThemeFlow(apply: () => void, from: Element | null | undefined) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => { ready?: Promise<unknown>; finished?: Promise<unknown> } }
  const root = document.documentElement
  if (!from || !motionOn() || !d.startViewTransition) { withThemeFade(apply); return }
  const b = from.getBoundingClientRect()
  const x = b.left + b.width / 2, y = b.top + b.height / 2
  // as far as the corner that is furthest from the button
  const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
  root.classList.add('theme-flow')
  const done = () => root.classList.remove('theme-flow')
  // flushSync: the button's own icon is already the new one when the browser takes the picture of the new page
  const vt = d.startViewTransition(() => flushSync(apply))
  void vt.ready?.then(() => root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${Math.ceil(r)}px at ${x}px ${y}px)`] },
    { duration: 620, easing: 'cubic-bezier(.45, 0, .2, 1)', fill: 'both', pseudoElement: '::view-transition-new(root)' })).catch(() => {})
  if (vt.finished) vt.finished.then(done, done)
  else window.setTimeout(done, 700)
}

/** 2 and 9: a bar slides from the old underline to the new one (FLIP), then the real underline takes over. */
function slideBetween(from: DOMRect, getTo: () => HTMLElement | null, tries = 30) {
  const to = getTo()
  if (!to) { if (tries > 0) requestAnimationFrame(() => slideBetween(from, getTo, tries - 1)); return }
  const r = to.getBoundingClientRect()
  if (Math.abs(r.left - from.left) < 2 && Math.abs(r.width - from.width) < 2) { if (tries > 0) requestAnimationFrame(() => slideBetween(from, getTo, tries - 1)); return }
  const bar = document.createElement('div')
  bar.className = 'm-slidebar'
  bar.style.left = `${r.left}px`
  bar.style.top = `${r.bottom - 2}px`
  bar.style.width = `${r.width}px`
  bar.style.transform = `translateX(${from.left - r.left}px) scaleX(${from.width / Math.max(1, r.width)})`
  document.body.appendChild(bar)
  to.classList.add('m-sliding')
  requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transform = 'none' }))
  window.setTimeout(() => { bar.remove(); to.classList.remove('m-sliding') }, 230)
}

/** Part C (21 Dec): RKS and Kinetic, not Fedrex (Kinetic added 21 Dec: "add light animations to kinetic as well, just like rks"). */
function rksMotionOn(): boolean {
  return motionOn() && document.documentElement.getAttribute('data-tenant') !== 'fedrex'
}

/** C2: after Previous page / Next page, the table those buttons page fades its rows in. */
function fadePagedTable(btn: HTMLElement) {
  let box: HTMLElement | null = btn.parentElement
  for (let i = 0; box && i < 6; i++, box = box.parentElement) {
    const all = Array.from(box.querySelectorAll('tbody'))
    if (all.length) {
      // the table just above the buttons (a page may hold more than one table)
      const body = all.filter((b) => b.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING).pop() ?? all[0]
      if (body.closest('[class*="backdrop-blur"]')) return
      requestAnimationFrame(() => replay(body, 'm-page-fade', 220))
      return
    }
  }
}

let installed = false
/** Call once at start-up (main.tsx). */
export function installMotion() {
  if (installed || typeof document === 'undefined') return
  installed = true
  document.addEventListener('click', (e) => {
    if (!motionOn()) return
    const t = e.target as Element | null
    const pager = t?.closest?.('button[aria-label="Next page"], button[aria-label="Previous page"]') as HTMLElement | null
    if (pager && !(pager as HTMLButtonElement).disabled && rksMotionOn()) { fadePagedTable(pager); return }
    const tab = t?.closest?.('[role="tab"]') as HTMLElement | null
    if (tab) {
      const list = tab.closest('[role="tablist"]')
      const old = list?.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement | null
      if (list && old && old !== tab && !list.closest('[class*="backdrop-blur"]')) slideBetween(old.getBoundingClientRect(), () => (list.querySelector('[role="tab"][aria-selected="true"]') as HTMLElement | null) === tab ? tab : null)
      return
    }
    const link = t?.closest?.('.rks-nav-link') as HTMLElement | null
    if (link && !link.classList.contains('is-active')) {
      const nav = link.parentElement
      const old = nav?.querySelector('.rks-nav-link.is-active') as HTMLElement | null
      if (nav && old) slideBetween(old.getBoundingClientRect(), () => { const a = nav.querySelector('.rks-nav-link.is-active') as HTMLElement | null; return a && a !== old ? a : null })
    }
  }, true)
  // C1: a checkbox or a round choice the person ticks springs once, with a ring, all three companies (styles/satisfy.css) (not on untick, not for boxes that load ticked)
  document.addEventListener('change', (e) => {
    const box = e.target as HTMLInputElement | null
    if (!box || box.tagName !== 'INPUT' || (box.type !== 'checkbox' && box.type !== 'radio') || !box.checked) return
    replay(box, 'm-tick', 480)
  }, true)
}
