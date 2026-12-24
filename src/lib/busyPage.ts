/**
 * Is anyone in the middle of something on this page? Asked before the page refreshes itself for a new version (F198): it must never happen to a person
 * who is typing, choosing or saving. When in doubt the answer is yes; the Refresh button is always there for the person.
 * The rule (mayRefresh) is pure and tested in tests/health/run.mjs; the rest only watches the page.
 */
export interface PageState {
  /** ms since the last key, click, touch or scroll, or since the person came back to this tab */
  quietFor: number
  /** saves and uploads still on their way */
  saving: number
  /** something was typed or chosen on this page and may not be saved */
  unsaved: boolean
  /** a window or form is open over the page */
  windowOpen: boolean
}
/** Nothing touched for this long counts as idle. */
export const IDLE_MS = 5 * 60_000
export const mayRefresh = (s: PageState): boolean => s.quietFor >= IDLE_MS && s.saving === 0 && !s.unsaved && !s.windowOpen

let saving = 0
export const writeStarted = () => { saving++ }
export const writeEnded = () => { saving = Math.max(0, saving - 1) }

let lastTouch = Date.now()
let picked = false // a choice made in a list, tick box, switch or file box since this page was opened
let typedGone = false // text typed in a box that has left the page since: another tab of a form may still hold it unsaved
const typed = new Map<HTMLElement, string>() // box -> what it held when it was first used

type Box = HTMLInputElement | HTMLTextAreaElement
const valueOf = (el: HTMLElement): string => ('value' in el ? (el as Box).value : el.textContent ?? '')
const isBox = (t: EventTarget | null): t is HTMLElement => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)
const isSearch = (el: HTMLElement) => el instanceof HTMLInputElement && (el.type === 'search' || el.getAttribute('role') === 'searchbox' || /^(search|find|filter)\b/i.test(el.placeholder || el.getAttribute('aria-label') || ''))

/** Any form that guards itself with the browser's "Leave site?" question (SaveScope, the booking editor) is asked the same way; no question is shown. */
let asking = false
/** True while mayRefresh asks: a listener that only wants to know the page really goes away leaves this event alone. */
export const isAskingUnsaved = () => asking
export function guarded(): boolean {
  asking = true
  try {
    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    return e.defaultPrevented
  } finally { asking = false }
}

/** Text was typed on this page. A box that has gone (another tab or step of the same form) counts too, until another page is opened. */
export function typedHere(): boolean {
  for (const [el, was] of typed) {
    const changed = valueOf(el) !== was
    if (el.isConnected) { if (changed) return true } else { typed.delete(el); if (changed) typedGone = true }
  }
  return typedGone
}
const unsaved = () => typedHere() || picked || guarded()

/** A window or side panel over the page. Several older ones (bank match, Paid, the SOA windows) carry no role, but all of them cover the screen. */
export const windowOpen = (): boolean => !!document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]')
  || [...document.querySelectorAll('.fixed.inset-0')].some((e) => e.getClientRects().length > 0 && getComputedStyle(e).pointerEvents !== 'none')

export function pageState(now = Date.now()): PageState {
  return {
    quietFor: now - lastTouch, saving, unsaved: unsaved(),
    windowOpen: windowOpen(),
  }
}

let installed = false
export function watchPage() {
  if (installed || typeof window === 'undefined') return
  installed = true
  const touch = () => { lastTouch = Date.now() }
  for (const ev of ['keydown', 'pointerdown', 'wheel', 'touchmove', 'paste', 'drop']) window.addEventListener(ev, touch, { passive: true, capture: true })
  window.addEventListener('pointermove', touch, { passive: true })
  // back in this tab: the person is about to use it
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') touch() })
  window.addEventListener('focus', touch)
  document.addEventListener('focusin', (e) => { if (isBox(e.target) && !typed.has(e.target) && !isSearch(e.target)) typed.set(e.target, valueOf(e.target)) }, true)
  document.addEventListener('input', (e) => { touch(); if (e.target instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(e.target.type)) picked = true }, true)
  document.addEventListener('change', (e) => { touch(); if (e.target instanceof HTMLSelectElement || (e.target instanceof HTMLInputElement && ['checkbox', 'radio', 'file'].includes(e.target.type))) picked = true }, true)
  document.addEventListener('drop', () => { picked = true }, true)
  document.addEventListener('click', (e) => { if ((e.target as Element | null)?.closest?.('[role="option"], [role="listbox"], [role="combobox"], [role="switch"], [role="checkbox"], [role="radio"]')) picked = true }, true)
}
/** Another page of the app was opened: what was chosen on the page before is gone with it. */
export const newPage = () => { typedHere(); picked = false; typedGone = false }
