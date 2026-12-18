import { useEffect, useRef, type RefObject } from 'react'

/**
 * Siddharth 51: every dropdown and menu closes on Esc and on a click or tap anywhere outside it, with no invisible
 * full-screen layer left behind to catch clicks. Pass the element (or elements, such as the button and the panel) that
 * count as "inside". Escape closes the newest open menu first.
 */
const stack: Array<() => void> = []

export function useDismiss(open: boolean, onClose: () => void, ...inside: Array<RefObject<HTMLElement | null>>) {
  const close = useRef(onClose)
  close.current = onClose
  const refs = useRef(inside)
  refs.current = inside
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
      close.current()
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
