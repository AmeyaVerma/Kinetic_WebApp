import type { OpsBooking } from '../components/ops/data'

/** The simple bookings list (Siddharth, 22 Dec): its pure parts, kept free of screens so the tests can load them. */

const norm = (v: string | null | undefined): string => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Everything a person may type to find a booking: its number, a container, HBL, MBL, the line's booking no., the names, the ports, the vessel. */
export type Findable = Pick<OpsBooking, 'ref' | 'containerNos' | 'hbl' | 'mbl' | 'lineBookingNo' | 'theirRef' | 'customer' | 'partyName' | 'shipper' | 'consignee' | 'line' | 'agent' | 'pol' | 'pod' | 'fpod' | 'vessel' | 'voyage'>

/**
 * Every word typed must be found somewhere on the booking, in any order ("maersk istanbul", "TGHU 1234567").
 * Case, spaces and dashes are ignored, so a number typed with spaces matches too.
 */
export function findsBooking(b: Findable, query: string): boolean {
  const words = query.split(/\s+/).map(norm).filter(Boolean)
  if (!words.length) return true
  const fields = [b.ref, ...b.containerNos, b.hbl, b.mbl, b.lineBookingNo, b.theirRef, b.customer, b.partyName, b.shipper, b.consignee, b.line, b.agent, b.pol, b.pod, b.fpod, b.vessel, b.voyage].map(norm)
  const whole = words.join('')
  return fields.some((f) => f.includes(whole)) || words.every((w) => fields.some((f) => f.includes(w)))
}

/** The booking date: the day the booking request came in (Lifecycle step 1), else the day the booking was added. */
export const bookingDate = (requestDate: string | null | undefined, created: string): string => (requestDate || created || '')
