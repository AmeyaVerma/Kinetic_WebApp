import { useEffect, useState } from 'react'
import { VoyageLine } from './ShippingScene'

/**
 * Shimmer placeholders (Launch kit A). Nothing shows for the first 300 ms, so a fast fetch never flickers; then shimmer rows; after 3 s a line says what is loading.
 * "Reduce motion" turns the shimmer into still grey blocks (see index.css).
 */
export function useAfter(ms: number): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => { const t = setTimeout(() => setOn(true), ms); return () => clearTimeout(t) }, [ms])
  return on
}

export function ShimmerRows({ rows = 5, className = '' }: { rows?: number; className?: string }) {
  return (
    <div className={`space-y-2.5 ${className}`} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="shimmer h-9 rounded-btn" style={{ width: `${100 - (i % 3) * 8}%` }} />)}
    </div>
  )
}

/** The replacement for a "Loading…" line. `what` names the thing that is loading, shown after 3 s ("Still loading 3,794 vessels…"). */
export function Loading({ what, rows = 4, className = '' }: { what?: string; rows?: number; className?: string }) {
  const show = useAfter(300)
  const slow = useAfter(3000)
  if (!show) return <div className={`min-h-[3rem] ${className}`} role="status" aria-label="Loading" />
  return (
    <div className={`rise-in ${className}`} role="status" aria-live="polite">
      <ShimmerRows rows={rows} />
      {slow && <p className="mt-3 text-xs text-muted">Still loading{what ? ` ${what}` : ''}…</p>}
    </div>
  )
}

/** A page of the app is on its way: the little ship, then the page's own white cards with their lines still to come. */
export function PageLoading() {
  const show = useAfter(300), slow = useAfter(3000)
  if (!show) return <div className="min-h-[3rem] py-6" role="status" aria-label="Loading" />
  const line = (w: string, h = 'h-3') => <div className={`shimmer ${h} rounded-full`} style={{ width: w }} />
  return (
    <div className="rise-in py-6" role="status" aria-live="polite" aria-label="Loading">
      <VoyageLine truck={document.documentElement.getAttribute('data-tenant') === 'fedrex'} />
      <div className="sd-page-wait" aria-hidden="true">
        {[62, 48, 56].map((w) => <div key={w} className="sd-wait-card">{line(`${w}%`)}{line('38%', 'h-6')}{line('80%', 'h-2.5')}</div>)}
        <div className="sd-wait-card sd-wait-wide">{line('22%')}{['96%', '88%', '92%', '74%'].map((x) => <div key={x} className="shimmer h-8 rounded-btn" style={{ width: x }} />)}</div>
      </div>
      {slow && <p className="mt-4 text-center text-xs text-muted">Still loading this page</p>}
    </div>
  )
}
