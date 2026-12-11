import { STEPS, stepIndex, type Step } from './soaSteps'

/** Draft, Matched, Approved, Sent, Settled: the steps up to the current one are filled. */
export function Stepper({ step, compact }: { step: Step; compact?: boolean }) {
  const at = stepIndex(step)
  return (
    <ol className="flex items-center gap-1" aria-label={`Step: ${step}`}>
      {STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-1">
          <span className={`flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-semibold ${i <= at ? 'bg-accent text-primary-ink' : 'bg-surface-head text-text-muted'}`} title={s}>{compact ? i + 1 : s}</span>
          {i < STEPS.length - 1 && <span className={`h-px ${compact ? 'w-2' : 'w-4'} ${i < at ? 'bg-accent' : 'bg-border'}`} />}
        </li>
      ))}
    </ol>
  )
}
