import { useEffect, useRef, type RefObject } from 'react'

const CAN = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
const reach = (box: ParentNode) => [...box.querySelectorAll<HTMLElement>(CAN)].filter((e) => e.tabIndex >= 0 && e.getClientRects().length > 0)

/** The open pop-ups, the newest last. One entry per window, however many parts of it use this hook. */
interface Open { box: HTMLElement; parts: number }
const stack: Open[] = []
/** The way back out of each window: what opened it, then the places around that, nearest first. */
const wayBack = new WeakMap<HTMLElement, HTMLElement[]>()

/** True unless another pop-up lies on top of this one. A window that does not use this hook counts as the top while none that does is open. */
export const isTopDialog = (box: HTMLElement | null) => !stack.length || stack[stack.length - 1].box === box

/** Read before the window is drawn: what has the focus may be gone the moment it opens (a line of a menu that closes, a pop-up that makes way). */
function pathOut(): HTMLElement[] {
  const out: HTMLElement[] = []
  for (let e = document.activeElement as HTMLElement | null; e && e !== document.body && e.tagName !== 'MAIN' && e.id !== 'root'; e = e.parentElement) {
    out.push(e)
    const before = wayBack.get(e)
    if (before) return [...out, ...before]
  }
  return out
}
function goBack(path: HTMLElement[]) {
  for (const e of path) {
    if (!e.isConnected || !e.getClientRects().length || e.closest('[aria-hidden="true"]')) continue
    const to = e.matches(CAN) || (e === path[0] && !e.matches(':disabled')) ? e : reach(e)[0]
    if (to) { to.focus({ preventScroll: true }); return }
  }
}

/**
 * Keyboard rules for a pop-up: the focus goes into it, Tab stays inside, and closing gives the focus back to what opened it
 * (or, when that is gone, to what stands nearest to where it was).
 * `inside` is the pop-up (role="dialog") or any element in it. Escape is the pop-up's own job (Modal does it).
 * Where the focus lands: the element marked data-first; else, with start 'field', the first box to fill; else the window itself
 * (needs tabIndex -1), so that nothing opens by itself and a phone's keyboard stays down. A box with autoFocus keeps the focus.
 */
export function useDialogKeys(inside: RefObject<HTMLElement | null>, open: boolean, start: 'field' | 'window' = 'field') {
  const path = useRef<HTMLElement[]>([])
  const was = useRef(false)
  if (open && !was.current && typeof document !== 'undefined') path.current = pathOut()
  was.current = open
  useEffect(() => {
    if (!open) return
    const box = inside.current?.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]')
    if (!box) return
    let me = stack.find((s) => s.box === box)
    if (me) me.parts++
    else { me = { box, parts: 1 }; stack.push(me); wayBack.set(box, path.current) }
    const mine = me
    const marked = inside.current?.querySelector<HTMLElement>('[data-first]')
    if (marked) marked.focus({ preventScroll: true })
    else if (document.activeElement === box || !box.contains(document.activeElement)) {
      const list = reach(box)
      const to = start === 'field' ? list.find((e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName)) ?? list[0] : box.hasAttribute('tabindex') ? box : list[0]
      to?.focus({ preventScroll: true })
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.defaultPrevented || !isTopDialog(box)) return
      const l = reach(box), a = document.activeElement as HTMLElement | null
      if (!l.length) { e.preventDefault(); return }
      if (a && a !== document.body && !box.contains(a)) {
        // a list or calendar that belongs to the window but is drawn on the page itself keeps its own Tab; the page behind does not
        if (!document.getElementById('root')?.contains(a)) return
      } else if (box.contains(a) && a !== box && a !== (e.shiftKey ? l[0] : l[l.length - 1])) return
      e.preventDefault(); (e.shiftKey ? l[l.length - 1] : l[0]).focus()
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (--mine.parts > 0) return
      const i = stack.indexOf(mine)
      if (i >= 0) stack.splice(i, 1)
      const a = document.activeElement
      // a window opened from this one, or a click elsewhere on the page, already has the focus: leave it there
      if (!a || a === document.body || box.contains(a)) goBack(wayBack.get(box) ?? [])
    }
  }, [open, inside, start])
}
