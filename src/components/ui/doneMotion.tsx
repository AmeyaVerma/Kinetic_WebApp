import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { SLIDE_MS, rksMotion, usePaidNow } from '../../lib/doneMotion'
import './doneMotion.css'

/** The drawings and hooks of lib/doneMotion.ts. RKS only; still, or not there at all, with Reduce motion. */

/** A green stamp. `after`: ms to wait, when several land in turn. */
export function PaidStamp({ after = 0, className = '' }: { after?: number; className?: string }) {
  return <span aria-hidden="true" data-testid="paid-stamp" className={`dm-stamp ${className}`} style={{ '--dm-wait': `${after}ms` } as CSSProperties}><span>Paid</span></span>
}
/** True from the moment this invoice became Paid by a payment recorded here, until the screen is left. */
export function usePaidStamp(id: string | null | undefined): boolean {
  const [on, setOn] = useState<string | null>(null)
  useEffect(() => usePaidNow.subscribe((s) => { if (id && s.ids.includes(id)) setOn(s.off ? null : id) }), [id])
  return !!id && on === id
}

/** The tick of a StepDot, drawing itself. */
export function DrawnTick({ size = 14 }: { size?: number }) {
  return <svg className="dm-draw" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12l5 5L20 6" pathLength={1} /></svg>
}

/**
 * Rows that slide to a new place. `arm` is called just before the state change that moves them: the next drawing is compared with where each
 * [data-slide] row stood, and only that one, so a refresh never moves anything. `lead` is the row that passes over the others.
 */
export function useSlide<T extends HTMLElement>() {
  const box = useRef<T>(null)
  const was = useRef<{ at: Map<string, number>; lead: string } | null>(null)
  const arm = useCallback((lead = '') => { was.current = rksMotion() && box.current ? { at: tops(box.current), lead } : null }, [])
  useLayoutEffect(() => {
    const w = was.current
    was.current = null
    if (!w || !box.current) return
    const now = tops(box.current)
    for (const el of box.current.querySelectorAll<HTMLElement>('[data-slide]')) {
      const key = el.dataset.slide!, a = w.at.get(key), b = now.get(key)
      if (a === undefined || b === undefined || Math.abs(a - b) < 1 || !el.animate) continue
      const first = !!w.lead && key.endsWith(w.lead)
      if (first) el.classList.add('dm-lead')
      const go = el.animate([{ transform: `translateY(${a - b}px)` }, { transform: 'none' }], { duration: SLIDE_MS, easing: 'cubic-bezier(.2, .8, .2, 1)' })
      go.onfinish = go.oncancel = () => el.classList.remove('dm-lead')
    }
  })
  return { box, arm }
}
function tops(box: HTMLElement): Map<string, number> {
  const top = box.getBoundingClientRect().top, m = new Map<string, number>()
  for (const el of box.querySelectorAll<HTMLElement>('[data-slide]')) { const r = el.getBoundingClientRect(); if (r.height) m.set(el.dataset.slide!, r.top - top) }
  return m
}

/** My work today with nothing left: a small ship crosses to the other port and stays there. */
export function AllDoneShip({ still = false, words = 'All done for today', bare = false }: { still?: boolean; words?: string; /** no line above it */ bare?: boolean }) {
  return (
    <div className={`${bare ? '' : 'border-t border-border '}px-5 pb-9 pt-8 text-center`} data-testid="all-done">
      <div className="dm-sea" aria-hidden="true">
        <span className={`dm-ship ${still ? 'dm-still' : ''}`}><svg viewBox="0 0 34 18"><rect x="3" y="4" width="5" height="8" rx="1" className="ss-hull" /><rect x="10" y="7" width="5" height="4" className="ss-c0" /><rect x="16" y="7" width="5" height="4" className="ss-c1" /><rect x="22" y="7" width="5" height="4" className="ss-c2" /><rect x="10" y="2.4" width="5" height="4" className="ss-c2" /><rect x="16" y="2.4" width="5" height="4" className="ss-c0" /><path d="M1 12 H29 L33 10 L29 17 H4 Q1.5 17 1 12 Z" className="ss-hull" /></svg></span>
        <span className="dm-water" /><span className="dm-water dm-water-2" />
      </div>
      <p role="status" className="mt-4 text-[15px] font-semibold text-text">{words}</p>
    </div>
  )
}
