/** RKS DSR: the "sector" of a booking is the country of its port of loading, upper case. It is derived, never typed or stored. */
export function sectorOf(country: string | null | undefined): string {
  const c = (country ?? '').trim()
  if (!c) return ''
  const up = c.toUpperCase()
  return up === 'TÜRKIYE' || up === 'TÜRKİYE' || up === 'TURKIYE' ? 'TURKEY' : up
}
