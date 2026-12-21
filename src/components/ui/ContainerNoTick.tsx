import { containerNoProblem } from '../../lib/containerNo'
import { MTick } from './motionKit'

const isRks = () => typeof document !== 'undefined' && ['rks', 'kinetic'].includes(document.documentElement.getAttribute('data-tenant') ?? '')

/**
 * RKS motion 70: a green tick that pops in at the end of a container number box once the typed number has all 11 characters and
 * passes the ISO 6346 check digit. Nothing extra on a failure (the box's own message stays as it was). Put it inside a `relative`
 * wrapper around the input. RKS only.
 */
export function ContainerNoTick({ value }: { value: string | null | undefined }) {
  const no = (value ?? '').replace(/[\s-]/g, '').toUpperCase()
  if (!isRks() || no.length !== 11 || containerNoProblem(no) !== null) return null
  return (
    <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center" aria-hidden="true">
      <span className="m-popin inline-flex" style={{ color: 'var(--success, #16a34a)' }}><MTick size={14} /></span>
    </span>
  )
}
