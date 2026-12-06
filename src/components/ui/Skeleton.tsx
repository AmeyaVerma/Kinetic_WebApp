/** A shimmering block, used instead of spinners. Size it with className (h-4 w-32 ...). Still grey under reduced motion. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`shimmer rounded-[8px] ${className}`} aria-hidden="true" />
}
export { ShimmerRows, Loading, PageLoading } from './Loading'
