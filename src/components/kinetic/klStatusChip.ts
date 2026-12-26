import type { ChipKind } from '../rks-booking/ui'

export const KL_STATUS_CHIP: Record<string, ChipKind> = {
  Booked: 'booked', 'CRO issued': 'booked', Allocated: 'booked', 'Empty out': 'transit', 'Gated in': 'arrived', 'Gated in full': 'arrived',
  'BL approved': 'arrived', 'BL released': 'transit', Sailed: 'transit', Arrived: 'arrived', Delivered: 'delivered', 'Empty returned': 'delivered',
  Closed: 'delivered', Hold: 'hold', Cancelled: 'booked',
}
