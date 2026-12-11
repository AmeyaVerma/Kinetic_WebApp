/** A grey placeholder block, used instead of spinners. Size it with className (h-4 w-32 ...). Still grey under reduced motion. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`shimmer rounded-chip ${className}`} aria-hidden="true" />
}

/** Placeholder table rows at the real row height, so the table does not jump when the data arrives. */
export function SkeletonRows({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div aria-hidden="true">
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex h-row items-center gap-4 border-b border-row-line px-4">
          {Array.from({ length: cols }, (_, c) => <div key={c} className="shimmer h-3 flex-1 rounded-chip" style={{ maxWidth: `${60 + ((r + c) % 3) * 20}%` }} />)}
        </div>
      ))}
    </div>
  )
}

/** A row of placeholder stat cards. */
export function SkeletonStats({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="rounded-card border border-border bg-surface px-4 py-3.5">
          <div className="shimmer h-2.5 w-20 rounded-chip" />
          <div className="shimmer mt-3 h-6 w-14 rounded-chip" />
        </div>
      ))}
    </div>
  )
}
export { ShimmerRows, Loading, PageLoading } from './Loading'
