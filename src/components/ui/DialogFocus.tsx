import { useEffect, useRef } from 'react'

const REACH = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Put inside a Modal: the keyboard starts on the first field, Tab stays in the window, and closing it puts the keyboard back where it was.
 * (The Modal itself closes with Escape.) Draws nothing.
 */
export function DialogFocus() {
  const mark = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const box = mark.current?.closest<HTMLElement>('[role="dialog"]')
    if (!box) return
    const reach = () => [...box.querySelectorAll<HTMLElement>(REACH)].filter((e) => e.offsetParent !== null || e === document.activeElement)
    const inBody = reach().find((e) => e.matches('input, select, textarea')) ?? reach().find((e) => e.getAttribute('aria-label') !== 'Close')
    inBody?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const all = reach(); if (!all.length) return
      const at = all.indexOf(document.activeElement as HTMLElement)
      if (e.shiftKey ? at <= 0 : at === all.length - 1 || at < 0) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus() }
    }
    box.addEventListener('keydown', key)
    return () => { box.removeEventListener('keydown', key); if (before?.isConnected) before.focus() }
  }, [])
  return <span ref={mark} hidden />
}
