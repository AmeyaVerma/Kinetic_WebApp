import { useLayoutEffect, useRef } from 'react'

/** Kinetic UI v2 (22 Dec): one glass pill that slides to the menu item you are on (kinetic-v2.css draws it). Kinetic only. */
export function useNavPill(on: boolean, pathname: string) {
  const nav = useRef<HTMLElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (!on) return
    const place = () => {
      const n = nav.current, p = pill.current
      if (!n || !p) return
      const a = n.querySelector<HTMLElement>(':scope > .rks-nav-link.is-active, :scope > div > .rks-nav-link.is-active')
      if (!a) { p.style.opacity = '0'; return }
      // offsets, not screen boxes, so the menu's own fade-in movement never throws the pill off
      let x = 0, y = 0, el: HTMLElement | null = a
      while (el && el !== n) { x += el.offsetLeft; y += el.offsetTop; el = el.offsetParent as HTMLElement | null }
      p.style.transform = `translateX(${x}px)`
      p.style.width = `${a.offsetWidth}px`
      p.style.height = `${a.offsetHeight}px`
      p.style.top = `${y}px`
      p.style.opacity = '1'
    }
    place()
    const raf = requestAnimationFrame(place) // fonts and the group buttons' labels settle a frame later
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    // the links too: on a phone the menu keeps its width while a count or the font changes a link's
    if (ro && nav.current) for (const el of [nav.current, ...nav.current.children]) if (el !== pill.current) ro.observe(el)
    window.addEventListener('resize', place)
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); window.removeEventListener('resize', place) }
  }, [on, pathname])
  return { nav, pill }
}
