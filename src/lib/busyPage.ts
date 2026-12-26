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
let picked = false // a list, tick box, switch, file box or a button of a form was used since this page was opened
let entered = false // a value put in a form without typing it: picked from a search list, a date from the calendar, a pasted file
let typedGone = false // text typed in a box that has left the page since: another tab of a form may still hold it unsaved
const typed = new Map<HTMLElement, string>() // box -> what it held when it was first used

type Box = HTMLInputElement | HTMLTextAreaElement
const valueOf = (el: HTMLElement): string => ('value' in el ? (el as Box).value : el.textContent ?? '')
const isBox = (t: EventTarget | null): t is HTMLElement => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || (t instanceof HTMLElement && t.isContentEditable)
const inText = (t: EventTarget | null): t is HTMLElement => isBox(t) && !(t instanceof HTMLInputElement && ['checkbox', 'radio', 'file', 'button', 'submit'].includes(t.type))
const isSearch = (el: HTMLElement) => el instanceof HTMLInputElement && (el.type === 'search' || el.getAttribute('role') === 'searchbox' || /^(search|find|filter)\b/i.test(el.placeholder || el.getAttribute('aria-label') || ''))

/** Boxes on the page itself: the search box of the top bar belongs to no form. */
const boxes = () => [...document.querySelectorAll<HTMLElement>('input:not([type=hidden]):not([type=date]), textarea, select, [contenteditable="true"]')].filter((e) => !e.closest('header, nav') && e.getClientRects().length > 0)
/** The page has something to fill in; one search box above a list is no form. */
const formHere = () => { const b = boxes(); return b.length > 1 || b.some((e) => !isSearch(e)) }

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

/** Something was typed or put in a form on this page: Refresh asks first. A box that has gone (another tab or step of the same form) counts too, until another page is opened. */
export function typedHere(): boolean {
  for (const [el, was] of typed) {
    const changed = valueOf(el) !== was
    if (el.isConnected) { if (changed) return true } else { typed.delete(el); if (changed) typedGone = true }
  }
  return typedGone || entered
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
  // the calendar of a date box fills it without the person ever being "in" the box
  document.addEventListener('input', (e) => { if (e.target instanceof HTMLInputElement && ['date', 'time', 'month', 'datetime-local'].includes(e.target.type)) entered = true }, true)
  document.addEventListener('drop', () => { entered = true }, true)
  document.addEventListener('paste', (e) => { if (e.clipboardData?.files.length) entered = true }, true)
  // a customer, port or item picked from the list under a "Search ..." box: those lists are plain buttons that act on the press and are gone before the click
  document.addEventListener('pointerdown', (e) => {
    const b = (e.target as Element | null)?.closest?.('button, [role="button"], label')
    if (!b || b.closest('header, nav, [data-testid="new-version"]')) return
    if (inText(document.activeElement)) entered = true
    else if (formHere()) picked = true
  }, true)
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && inText(e.target) && !e.target.closest('header, nav')) picked = true }, true)
  document.addEventListener('click', (e) => { if ((e.target as Element | null)?.closest?.('[role="option"], [role="listbox"], [role="combobox"], [role="switch"], [role="checkbox"], [role="radio"], [aria-pressed]')) picked = true }, true)
}
/** Another page of the app was opened: what was chosen on the page before is gone with it. */
export const newPage = () => { typedHere(); picked = false; entered = false; typedGone = false }
