import { useSyncExternalStore, type RefObject } from 'react'

/** For Next, Back and Confirm of a form with steps: goes to the first date that was typed and not understood (DateInput says so in words), so that the form
 *  never goes on without it. False when there is none. Looks in the pop-up that is open on top. */
export function stopAtBadDate(root: ParentNode | null | undefined = [...document.querySelectorAll('[role="dialog"]')].at(-1)): boolean {
  const el = root?.querySelector<HTMLElement>('input[data-bad-date]')
  el?.focus()
  return !!el
}

/**
 * kr/062: while a date box shows a date it refused, the form around it does not save (before, the old date was saved and nobody was told).
 * Every DateInput reports here, so a form needs nothing of its own: its saving buttons turn grey, and a press on one goes to the date instead.
 * A form that shows its own "Still needed" line asks useBadDate.
 */
const bad = new Set<HTMLInputElement>()
const listeners = new Set<() => void>()
const WHY = 'Correct the date marked in red first'
const BUTTON = 'button, input[type="submit"]'
const FORM = '[role="dialog"], [role="alertdialog"]'
const PRIMARY = '.bg-primary, .bg-accent, .bk-btn-primary, .ops-btn-primary, .is-main'

/** Is this a button that saves? In a pop-up or a form the main button always is; on a page only by its words, because a page also has buttons that only open something. */
export function savesByLook(b: { text: string; main: boolean; submit: boolean; choice: boolean; inForm: boolean }): boolean { // choice: also a button marked data-opens, which only goes to a tab
  if (b.choice) return false // one of a row of choices (Import, Export), drawn like a main button while chosen
  if (b.submit) return true
  const t = b.text.trim()
  if (/^(cancel|close|back|go back|new\b|open\b|view\b|undo\b)/i.test(t)) return false
  if (!b.inForm && /^record (a |an )?(payment|advance|roll|move)\b/i.test(t)) return false // on a page these open the panel, for example beside each invoice of a report
  if (/^(save|record|submit|confirm)\b/i.test(t)) return true
  if (/^upload( anyway)?$/i.test(t)) return b.main // the bill in the purchase form of a booking; "Upload now" and "Upload a new one" only open something
  return b.main && (b.inForm || /^(add|allow|apply|approve|attach|book|create|done|enter|issue|keep|make|mark|move|next|put|release|roll|send|set|start|update|yes)\b/i.test(t))
}

const saves = (b: HTMLElement, inForm: boolean) => savesByLook({
  text: b.textContent || (b as HTMLInputElement).value || '', main: b.matches(PRIMARY), inForm,
  submit: b.getAttribute('type') === 'submit', choice: b.matches('[data-opens], [aria-pressed], [role="radio"], [role="tab"], [aria-expanded]'),
})

/** What the date belongs to: its pop-up or form; on a page the nearest part around it that has a saving button. */
function saversOf(date: HTMLElement): HTMLElement[] {
  const own = date.closest<HTMLElement>(FORM) ?? date.closest('form')
  if (own) return [...own.querySelectorAll<HTMLElement>(BUTTON)].filter((b) => saves(b, true))
  for (let e = date.parentElement; e; e = e.parentElement) {
    const found = [...e.querySelectorAll<HTMLElement>(BUTTON)].filter((b) => !b.closest(FORM) && saves(b, false))
    if (found.length) return found
  }
  return []
}

const seen = (el: HTMLInputElement) => el.isConnected && !el.disabled && el.getClientRects().length > 0
let marked: HTMLElement[] = [], watch: MutationObserver | null = null, due = 0

function draw() {
  const now = new Set([...bad].filter(seen).flatMap(saversOf))
  for (const b of marked) if (!now.has(b)) { b.removeAttribute('data-date-off'); b.removeAttribute('aria-disabled') }
  for (const b of now) if (!b.hasAttribute('data-date-off')) { b.setAttribute('data-date-off', WHY); b.setAttribute('aria-disabled', 'true') }
  marked = [...now]
}

function onClick(e: MouseEvent) {
  const b = (e.target as Element | null)?.closest?.<HTMLElement>(BUTTON)
  const date = b && [...bad].find((d) => seen(d) && saversOf(d).includes(b))
  if (!date) return
  e.preventDefault(); e.stopImmediatePropagation()
  date.focus(); date.scrollIntoView({ block: 'nearest' })
}

/** The date box says whether what is typed in it is refused. */
export function reportDate(el: HTMLInputElement | null, isBad: boolean) {
  if (!el || bad.has(el) === isBad) return
  if (isBad) bad.add(el); else bad.delete(el)
  if (bad.size && !watch) {
    document.addEventListener('click', onClick, true)
    watch = new MutationObserver(() => { cancelAnimationFrame(due); due = requestAnimationFrame(draw) }) // a button drawn later, for example the next step of a form
    watch.observe(document.body, { childList: true, subtree: true })
  } else if (!bad.size && watch) {
    document.removeEventListener('click', onClick, true)
    watch.disconnect(); watch = null; cancelAnimationFrame(due)
  }
  draw()
  listeners.forEach((f) => f())
}

/** True while a date inside this form is refused. */
export function useBadDate(root: RefObject<HTMLElement | null>): boolean {
  return useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f) } }, () => [...bad].some((d) => !!root.current?.contains(d)))
}
