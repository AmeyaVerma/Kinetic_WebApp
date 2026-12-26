import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '../ui/Button'
import { DrawnTick } from '../ui/doneMotion'

/** The small parts My work today and Delivery orders share (mockups 3 and 4). */
const TONE = {
  danger: 'bg-ers text-er', warn: 'bg-chip-customs-bg text-chip-customs-fg', accent: 'bg-accent-tint text-accent', muted: 'bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-text-2',
} as const
export type WorkPillTone = keyof typeof TONE
export function WorkPill({ tone, children, title }: { tone: WorkPillTone; children: ReactNode; title?: string }) {
  return <span title={title} className={`inline-flex min-h-7 max-w-full items-center rounded-full px-3 py-0.5 text-[13px] font-semibold ${TONE[tone]}`}>{children}</span>
}

/** Done (green tick), missing and ours to chase (red mark), or not yet (dashed ring). */
export function StepDot({ on, alert, label, fresh }: { on: boolean; alert?: boolean; label: string; /** done by the press just made: the tick draws itself */ fresh?: boolean }) {
  const cls = 'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full'
  if (on) return <span role="img" aria-label={label} title={label} className={`${cls} bg-ok text-white ${fresh ? 'dm-pop' : ''}`}>{fresh ? <DrawnTick /> : <Check size={14} strokeWidth={3} aria-hidden="true" />}</span>
  if (alert) return <span role="img" aria-label={label} title={label} className={`${cls} bg-er text-[13px] font-bold text-white`}>!</span>
  return <span role="img" aria-label={label} title={label} className={`${cls} border-2 border-dashed border-[color-mix(in_srgb,var(--text)_32%,transparent)]`} />
}

const BTN = 'min-h-10 justify-center whitespace-nowrap !text-[13px] font-semibold'
/** One button size for both screens: a finger-sized target on a phone, the same width rules on a computer. */
export function WorkButton({ to, onClick, main, disabled, children, label }: { to?: string; onClick?: () => unknown; main?: boolean; disabled?: boolean; children: ReactNode; label?: string }) {
  if (to) return <Link to={to} aria-label={label} className={`press inline-flex items-center rounded-btn px-3.5 ${BTN} ${main ? 'bg-primary text-primary-ink hover:bg-primary-hover' : 'border border-line bg-surface text-body hover:bg-surface-2'}`}>{children}</Link>
  return <Button size="sm" variant={main ? 'primary' : 'secondary'} className={`${BTN} !px-3.5`} aria-label={label} disabled={disabled} onClick={onClick as () => void}>{children}</Button>
}
