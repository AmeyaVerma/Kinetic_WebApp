/** The booking type people see: Export, Import, or Cross trade (a Kinetic booking between two foreign ports, stored as an Export). */
export function bookingTypeLabel(b: { direction?: string | null; crossTrade?: boolean | null }): string {
  if (b.crossTrade) return 'Cross trade'
  return b.direction ?? ''
}
