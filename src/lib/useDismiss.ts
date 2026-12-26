import { useEffect, useRef, type RefObject } from 'react'
import { newKeys } from './tabArrows'

/**
 * Siddharth 51: every dropdown and menu closes on Esc and on a click or tap anywhere outside it, with no invisible
 * full-screen layer left behind to catch clicks. Pass the element (or elements, such as the button and the panel) that
 * count as "inside". Escape closes the newest open menu first and gives the focus back to what opened it (not at Fedrex, and
 * not after a click elsewhere: the person has already gone there).
 */
const stack: Array<() => void> = []

function giveBack(back: HTMLElement | null, boxes: (HTMLElement | null)[]) {
  const now = document.activeElement
  if (now && now !== document.body && now.isConnected && !boxes.some((b) => b?.contains(now))) return // something else has taken the focus on purpose
  const to = back && back !== document.body && back.isConnected && back.getClientRects().length ? back : boxes.find((b) => b?.isConnected)?.querySelector<HTMLElement>('button, a[href], [tabindex="0"]')
  to?.focus({ preventScroll: true })
}

export function useDismiss(open: boolean, onClose: () => void, ...inside: Array<RefObject<HTMLElement | null>>) {
  const close = useRef(onClose)
  close.current = onClose
  const refs = useRef(inside)
  refs.current = inside
  // read while the menu is being drawn, before anything in it takes the focus
  const opener = useRef<HTMLElement | null>(null), was = useRef(false)
  if (open && !was.current && typeof document !== 'undefined') opener.current = document.activeElement as HTMLElement | null
  was.current = open
  useEffect(() => {
    if (!open) return
    const me = () => close.current()
    stack.push(me)
    const down = (e: MouseEvent | TouchEvent) => {
      const t = e.target as Node | null
      if (!t || !(t as Node).isConnected) return
      if (refs.current.some((r) => r.current?.contains(t))) return
      close.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || stack[stack.length - 1] !== me) return
      e.preventDefault() // a Modal around the menu stays open (it skips an Escape already used)
      const back = opener.current, boxes = refs.current.map((r) => r.current)
      close.current()
      if (newKeys()) window.setTimeout(() => giveBack(back, boxes), 0)
    }
    document.addEventListener('mousedown', down)
    document.addEventListener('touchstart', down, { passive: true })
    document.addEventListener('keydown', key)
    return () => {
      const i = stack.indexOf(me)
      if (i >= 0) stack.splice(i, 1)
      document.removeEventListener('mousedown', down)
      document.removeEventListener('touchstart', down)
      document.removeEventListener('keydown', key)
    }
  }, [open])
}
