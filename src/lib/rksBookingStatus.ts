import { containerBreakdown } from './containerLabel'
import type { FfShipment } from './types'
import type { PillTone } from '../components/ui/Pill'
import { holdWord } from './holdReasons'

/**
 * The one status word a booking shows in the list and on its page (K21).
 * On hold is amber everywhere. In transit blue, docs pending amber, check route red, booked grey, delivered green.
 */
export interface BookingStatus { label: string; tone: PillTone }

export function bookingStatus(f: Pick<FfShipment, 'workflowStatus' | 'onHold' | 'holdReason' | 'lcClosed' | 'lcDone' | 'lcStage' | 'portOfLoading' | 'origin' | 'destination'>): BookingStatus {
  if (f.workflowStatus === 'Cancelled') return { label: 'Cancelled', tone: 'nu' }
  if (f.onHold) return { label: holdWord(f.holdReason), tone: 'wa' }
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

/** "8 × 40'RF, 8 × 20'GP", "16 × 40'HC" or "16 (type not set)"; empty for Air and Road. One formatter shared with the DSR and the downloads (lib/containerLabel). */
export function containersLabel(f: Pick<FfShipment, 'numberOfContainers' | 'sizeOfContainer' | 'containerType' | 'mode'> & { containerTypes?: { t: string; n: number }[] }): string {
  if (f.mode === 'Air' || f.mode === 'Road') return ''
  return containerBreakdown({ count: f.numberOfContainers, types: f.containerTypes, size: f.sizeOfContainer, type: f.containerType })
}
