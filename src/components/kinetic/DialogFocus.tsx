import { useEffect, useRef } from 'react'

const STOP = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
const usable = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>(STOP)].filter((e) => e.tabIndex !== -1 && e.getClientRects().length > 0)

/**
 * Put inside a <Modal>: the keyboard starts in the window, Tab stays inside it, and closing brings the focus back to where it was.
 * It finds its own window, so the shared Modal does not change for the other screens.
 */
export function DialogFocus() {
  const at = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const box = at.current?.closest<HTMLElement>('[role=dialog]')
    if (!box) return
    const body = at.current?.parentElement
    if (!box.contains(document.activeElement)) ((body && usable(body)[0]) ?? usable(box)[0])?.focus()
    const tab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const list = usable(box); if (!list.length) return
      const first = list[0], last = list[list.length - 1], on = document.activeElement
      if (e.shiftKey && (on === first || !box.contains(on))) { e.preventDefault(); last.focus() } else if (!e.shiftKey && (on === last || !box.contains(on))) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', tab)
    return () => { document.removeEventListener('keydown', tab); setTimeout(() => { if (before?.isConnected) before.focus() }, 0) }
  }, [])
  return <span ref={at} hidden />
}
