import { useEffect, useState } from 'react'
import { Card } from './Card'
import { reducedMotion } from './motion'

/** Counts from 0 to `to` over 0.9 s (no count under reduced motion). */
export function useCountUp(to: number, ms = 900): number {
  const [v, setV] = useState(() => (reducedMotion() ? to : 0))
  useEffect(() => {
    if (reducedMotion()) { setV(to); return }
    let raf = 0
    const t0 = performance.now()
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms)
      setV(to * (1 - Math.pow(1 - p, 3)))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [to, ms])
  return v
}

/** A small line that draws itself in over 1.4 s. */
export function Sparkline({ points, className = '' }: { points: number[]; className?: string }) {
  if (points.length < 2) return null
  const min = Math.min(...points), max = Math.max(...points), span = max - min || 1
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${(i / (points.length - 1)) * 100},${28 - ((p - min) / span) * 26}`).join(' ')
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={`mt-2 h-[30px] w-full ${className}`} aria-hidden="true">
      <path d={d} fill="none" stroke="var(--acc)" strokeWidth="2" vectorEffect="non-scaling-stroke" pathLength={300} className="spark-draw" />
    </svg>
  )
}

/** KPI tile: label, value (counts up), context line, optional sparkline. Clickable when `onClick` is given. */
export function NumberCard({ label, value, format, context, spark, onClick }: {
  label: string
  value: number
  format?: (n: number) => string
  context?: string
  spark?: number[]
  onClick?: () => void
}) {
  const n = useCountUp(value)
  const fmt = format ?? ((x: number) => Math.round(x).toLocaleString('en-IN'))
  return (
    <Card hover={!!onClick} onClick={onClick} className={`group relative px-5 py-[18px] ${onClick ? 'cursor-pointer' : ''}`}>
      {onClick && <span aria-hidden className="absolute right-4 top-4 text-sm text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-primary">→</span>}
      <div className="text-xs font-medium text-mut">{label}</div>
      <div className="my-1.5 text-[28px] font-bold leading-tight tracking-[-0.02em] text-ink tabular-nums">{fmt(n)}</div>
      {context && <div className="text-xs text-mut">{context}</div>}
      {spark && <Sparkline points={spark} />}
    </Card>
  )
}
