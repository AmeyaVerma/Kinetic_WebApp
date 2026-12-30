import { useEffect, type RefObject } from 'react'
import { reducedMotion } from '../components/ui/motion'

/**
 * siddharth, 30 Dec: "liquid gradient cards which move with the cursor". Every .lq layer inside `root` (components/ui/Liquid.tsx) follows the
 * pointer: its parts each trail at their own pace, so the colour bends like a liquid. A card further from the pointer moves less.
 * Transform only, one animation frame loop for the page, asleep when nothing moves. On a phone and under "Reduce motion" there is no
 * pointer to follow: the parts drift slowly in CSS, or stand still.
 */
export function useLiquid(root: RefObject<HTMLElement | null>, deps: unknown = 0) {
  useEffect(() => {
    const el = root.current
    if (!el || reducedMotion() || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return
    type Part = { node: HTMLElement; reach: number; pace: number; x: number; y: number }
    const cards = Array.from(el.querySelectorAll<HTMLElement>('.lq')).map((lq) => ({
      box: lq.parentElement as HTMLElement, tx: 0, ty: 0,
      parts: Array.from(lq.querySelectorAll<HTMLElement>('[data-reach]')).map((node): Part => ({ node, reach: Number(node.dataset.reach), pace: Number(node.dataset.pace), x: 0, y: 0 })),
    }))
    let raf = 0
    const step = () => {
      let moving = false
      for (const c of cards) for (const p of c.parts) {
        const gx = c.tx * p.reach, gy = c.ty * p.reach
        p.x += (gx - p.x) * p.pace; p.y += (gy - p.y) * p.pace
        if (Math.abs(gx - p.x) + Math.abs(gy - p.y) > 0.2) moving = true
        p.node.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`
      }
      raf = moving ? requestAnimationFrame(step) : 0
    }
    const wake = () => { if (!raf) raf = requestAnimationFrame(step) }
    const move = (e: PointerEvent) => {
      for (const c of cards) {
        const r = c.box.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2)
        // full reach over the card, fading to a fifth two card widths away
        const out = Math.max(0, Math.hypot(Math.max(0, Math.abs(dx) - r.width / 2), Math.max(0, Math.abs(dy) - r.height / 2)) / (r.width * 2))
        const k = 1 - Math.min(0.8, out)
        c.tx = Math.max(-r.width / 2, Math.min(r.width / 2, dx)) * k
        c.ty = Math.max(-r.height / 2, Math.min(r.height / 2, dy)) * k
      }
      wake()
    }
    const leave = () => { for (const c of cards) { c.tx = 0; c.ty = 0 } wake() }
    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('pointermove', move); document.documentElement.removeEventListener('pointerleave', leave) }
  }, [root, deps])
}
