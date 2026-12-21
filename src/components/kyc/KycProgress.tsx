/**
 * RKS animation 58 (Siddharth's 60, 20 Dec): a thin bar for how much of a KYC checklist is in. It fills with a transform (scaleX)
 * over 500 ms (src/styles/motion-pages.css). RKS only: Kinetic and Fedrex keep their look, so nothing is drawn for them.
 */
export function KycProgress({ have, need }: { have: number; need: number }) {
  if (typeof document === 'undefined' || !['rks', 'kinetic'].includes(document.documentElement.getAttribute('data-tenant') ?? '') || need <= 0) return null
  const p = Math.max(0, Math.min(1, have / need))
  return (
    <div className="flex items-center gap-2" aria-hidden="true">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-head">
        <div className="m-kyc-fill m-scale-x h-full w-full rounded-full bg-accent" style={{ transform: `scaleX(${p})` }} />
      </div>
      <span className="text-[11px] tabular-nums text-text-muted">{have} of {need}</span>
    </div>
  )
}
