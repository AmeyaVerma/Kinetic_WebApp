import { useEffect, useRef } from 'react'
import { liquidOn } from '../../lib/liquid'

/** The liquid colour inside a card, filling its positioned parent (styles/white-auth.css; lib/liquid.ts draws it). Decoration only. */
export function Liquid() {
  const box = useRef<HTMLSpanElement>(null), cv = useRef<HTMLCanvasElement>(null)
  useEffect(() => (box.current && cv.current ? liquidOn(cv.current, box.current) : undefined), [])
  return <span ref={box} className="lq" aria-hidden="true"><canvas ref={cv} /></span>
}

/** The same behind the content of a page's own card (styles/white-erp.css). */
export function LiquidBack() { return <span className="lq-back" aria-hidden="true"><Liquid /></span> }
