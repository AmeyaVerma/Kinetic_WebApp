// Surrender tracker rules (2460), kept apart from klRelease.ts so tests can load them without the database client.

export type SurrenderState = 'Original out' | 'Waits payment' | 'Send to agent' | 'Waiting for agent' | 'DO pending' | 'Done'

/** The work first: what needs a hand now, then what waits on others, then done; inside each, the nearest arrival first. */
const STATE_ORDER: Record<SurrenderState, number> = { 'Send to agent': 0, 'Waits payment': 1, 'DO pending': 2, 'Waiting for agent': 3, 'Original out': 4, Done: 5 }
export function sortSurrenders<T extends { state: SurrenderState; eta: string | null; bookingRef: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || (a.eta ?? '9999').localeCompare(b.eta ?? '9999') || a.bookingRef.localeCompare(b.bookingRef))
}

/** Which tracker list a row belongs to. Original BLs still out with the shipper are not surrendered yet, so they sit apart. */
export type SurrenderView = 'open' | 'done' | 'originals'
export function surrenderView(state: SurrenderState): SurrenderView {
  if (state === 'Original out') return 'originals'
  return state === 'Done' ? 'done' : 'open'
}

