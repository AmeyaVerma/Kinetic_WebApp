import { Chip } from '../ui/Chip'
import { nvChip, nvStatusLabel } from '../../pages/kinetic/klNvList'

/**
 * An NVOCC booking's status chip in the RKS stage colours (klNvList.nvChip). Closed and Cancelled draw as an outlined grey chip,
 * the same size and type as the others, so a finished booking never looks like a new Booked one.
 */
export function KlNvChip({ status, title }: { status: string; title?: string }) {
  const look = nvChip(status)
  if (look.muted) {
    return <span title={title} className="inline-flex items-center whitespace-nowrap rounded-chip border border-border px-2 py-[2px] text-fs-caption font-semibold text-text-muted">{nvStatusLabel(status)}</span>
  }
  return <Chip variant={look.variant} title={title}>{nvStatusLabel(status)}</Chip>
}
