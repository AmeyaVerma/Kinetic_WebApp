import type { FfShipment } from './types'

/** 7 Dec (Phase 35): true while a closed booking is read-only (no approved edit window open). Matches ff_booking_locked() on the server (0235). */
export const bookingLocked = (s: FfShipment) => !!s.closedAt && (!s.reopenUntil || new Date(s.reopenUntil).getTime() < Date.now())
