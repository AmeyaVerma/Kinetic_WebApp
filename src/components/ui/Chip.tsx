import type { ReactNode } from 'react'
import { useChangeClass } from './motionKit'

/** Status chip variants from the spec (section 2). transit = moving (blue), arrived = accent (teal), customs = warning (amber),
 *  hold = danger (red), booked = neutral (grey), delivered = success (green). */
export type ChipVariant = 'transit' | 'arrived' | 'customs' | 'hold' | 'booked' | 'delivered'

const CLS: Record<ChipVariant, string> = {
  transit: 'bg-chip-transit-bg text-chip-transit-fg',
  arrived: 'bg-chip-arrived-bg text-chip-arrived-fg',
  customs: 'bg-chip-customs-bg text-chip-customs-fg',
  hold: 'bg-chip-hold-bg text-chip-hold-fg',
  booked: 'bg-chip-booked-bg text-chip-booked-fg',
  delivered: 'bg-chip-delivered-bg text-chip-delivered-fg',
}

/** Plain-language aliases, so a screen can pass a tone instead of a shipment word. */
export const CHIP_TONE: Record<'info' | 'accent' | 'warning' | 'danger' | 'neutral' | 'success', ChipVariant> = {
  info: 'transit', accent: 'arrived', warning: 'customs', danger: 'hold', neutral: 'booked', success: 'delivered',
}

/** Best-guess variant for a status word ("In transit", "On hold", "Delivered" ...). Unknown words are neutral. */
export function chipFor(status: string | null | undefined): ChipVariant {
  const s = (status ?? '').toLowerCase()
  if (/hold|reject|overdue|fail|block|detention|danger/.test(s)) return 'hold'
  if (/deliver|closed|done|complete|approved|paid|settled|returned/.test(s)) return 'delivered'
  if (/custom|pending|waiting|draft|due|warn|ending|review/.test(s)) return 'customs'
  if (/transit|sail|on the water|on board|moving|shipped|loaded/.test(s)) return 'transit'
  if (/arriv|discharg|berth|accent|live/.test(s)) return 'arrived'
  return 'booked'
}

/** A 4 px-radius chip, 11 / 600. Pass `variant`, or `status` to pick one from the word. */
export function Chip({ variant, status, children, className = '', title }: { variant?: ChipVariant; status?: string; children?: ReactNode; className?: string; title?: string }) {
  const v = variant ?? chipFor(status)
  // motion 21 (RKS): pops once when the status changes; the colour change eases
  const pop = useChangeClass(`${v}|${typeof children === 'string' || typeof children === 'number' ? children : status ?? ''}`)
  return (
    <span title={title} className={`${pop} transition-colors duration-200 inline-flex items-center whitespace-nowrap rounded-chip px-2 py-[3px] text-fs-caption font-semibold ${CLS[v]} ${className}`}>
      {children ?? status}
    </span>
  )
}
