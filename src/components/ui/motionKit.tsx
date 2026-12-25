/**
 * RKS motion kit, React parts (Siddharth's 60 animations, 20 Dec). See src/styles/motion.css and src/lib/motionKit.ts.
 * All of these show the final state at once for Kinetic, Fedrex, or anyone with "Reduce motion" on.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { motionOn } from '../../lib/motionKit'

/** A tick that draws itself (12, 25, 38, 46, 50, 51, 53, 57, 58, 60). */
export function MTick({ size = 14, className = '' }: { size?: number; className?: string }) {
  return (
    <svg className={`m-tick ${className}`} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** A class that is on for `ms` each time `value` changes (not on first show). Use for a pop on a count or a status (5, 21, 47, 59). */
export function useChangeClass(value: unknown, cls = 'm-pop', ms = 320): string {
  const first = useRef(true)
  const prev = useRef(value)
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (first.current) { first.current = false; prev.current = value; return }
    if (Object.is(prev.current, value)) return
    prev.current = value
    if (!motionOn()) return
    setOn(false)
    const r = requestAnimationFrame(() => setOn(true))
    const t = window.setTimeout(() => setOn(false), ms)
    return () => { cancelAnimationFrame(r); window.clearTimeout(t) }
  }, [value, ms])
  return on ? cls : ''
}

/** Keeps something on screen for `ms` after `open` turns false, so it can play its closing animation (3, 10, 13, 14). */
export function useExit(open: boolean, ms = 180): { show: boolean; closing: boolean } {
  const [show, setShow] = useState(open)
  useEffect(() => {
    if (open) { setShow(true); return }
    if (!show) return
    if (!motionOn()) { setShow(false); return }
    const t = window.setTimeout(() => setShow(false), ms)
    return () => window.clearTimeout(t)
  }, [open, ms, show])
  return { show: open || show, closing: !open && show }
}

const NUM = /-?[\d,]+(?:\.\d+)?/

function fmtLike(sample: string, n: number): string {
  const dec = (sample.split('.')[1] ?? '').length
  const neg = n < 0
  const fixed = Math.abs(n).toFixed(dec)
  const [i, d] = fixed.split('.')
  let int = i
  if (sample.includes(',')) {
    // Indian grouping when the sample uses it (12,34,567), else thousands (1,234,567)
    const indian = /\d,\d\d,\d{3}/.test(sample)
    int = indian ? i.replace(/(\d)(?=(\d\d)+\d$)/g, '$1,') : i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  }
  return `${neg ? '-' : ''}${int}${d !== undefined ? `.${d}` : ''}`
}

/**
 * A figure that counts up from 0 the first time it shows (27, 49, 52: 600 ms) and rolls to a new value when it changes (42: 300 ms).
 * Takes the figure as it would be printed ("₹1,84,300", "48", "$12.50"); anything that isn't a plain figure is shown as is.
 */
export function CountUp({ value, ms = 600, rollMs = 300 }: { value: ReactNode; ms?: number; rollMs?: number }) {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : null
  const m = text?.match(NUM)
  const target = m ? Number(m[0].replace(/,/g, '')) : NaN
  const [shown, setShown] = useState<string | null>(() => (m && Number.isFinite(target) && motionOn() ? text!.replace(m[0], fmtLike(m[0], 0)) : null))
  const last = useRef<number | null>(null)
  useEffect(() => {
    if (!text || !m || !Number.isFinite(target)) { setShown(null); return }
    const from = last.current ?? 0
    last.current = target
    if (!motionOn() || from === target) { setShown(null); return }
    const dur = from === 0 && ms ? ms : rollMs
    const start = performance.now()
    let raf = 0
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / dur)
      const e = 1 - Math.pow(1 - p, 3)
      setShown(text.replace(m[0], fmtLike(m[0], from + (target - from) * e)))
      if (p < 1) raf = requestAnimationFrame(step)
      else setShown(null)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])
  if (text === null) return <>{value}</>
  return <>{shown ?? text}</>
}
