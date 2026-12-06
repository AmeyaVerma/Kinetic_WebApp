import type { FfShipment } from './types'
import type { PillTone } from '../components/ui/Pill'

/**
 * The one status word a booking shows in the list and on its page (K21).
 * On hold is amber everywhere. In transit blue, docs pending amber, check route red, booked grey, delivered green.
 */
export interface BookingStatus { label: string; tone: PillTone }

export function bookingStatus(f: Pick<FfShipment, 'workflowStatus' | 'onHold' | 'lcClosed' | 'lcDone' | 'lcStage' | 'portOfLoading' | 'origin' | 'destination'>): BookingStatus {
  if (f.workflowStatus === 'Cancelled') return { label: 'Cancelled', tone: 'nu' }
  if (f.onHold) return { label: 'On hold', tone: 'wa' }
  if (f.lcClosed) return { label: 'Delivered', tone: 'ok' }
  const pol = (f.portOfLoading || f.origin || '').trim().toLowerCase()
  const pod = (f.destination || '').trim().toLowerCase()
  if (!pod || (pol && pol === pod)) return { label: 'Check route', tone: 'er' }
  if (!f.lcDone) return { label: 'Booked', tone: 'nu' }
  const stage = f.lcStage ?? ''
  if (/arriv|deliver/i.test(stage)) return { label: 'Arrived', tone: 'in' }
  if (/sail|on board|transit/i.test(stage)) return { label: 'In transit', tone: 'in' }
  if (/doc|bl\b|hbl|mbl|draft|si\b/i.test(stage)) return { label: 'Docs pending', tone: 'wa' }
  return { label: 'In progress', tone: 'in' }
}

/** "2 × 40' HC" from the booking's container fields, or an empty string when there are none. */
export function containersLabel(f: Pick<FfShipment, 'numberOfContainers' | 'sizeOfContainer' | 'containerType' | 'mode'>): string {
  if (f.mode === 'Air' || f.mode === 'Road') return ''
  const n = String(f.numberOfContainers ?? '').trim()
  const size = String(f.sizeOfContainer ?? '').trim()
  const type = String(f.containerType ?? '').trim()
  const what = [size && (/['′]/.test(size) ? size : `${size}'`), type].filter(Boolean).join(' ')
  if (!n && !what) return ''
  return [n, what].filter(Boolean).join(' × ')
}
