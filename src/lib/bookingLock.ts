import type { FfShipment } from './types'

/** 7 Dec (Phase 35): true while a closed booking is read-only (no approved edit window open). Matches ff_booking_locked() on the server (0235). */
export const bookingLocked = (s: Pick<FfShipment, 'closedAt' | 'reopenUntil'>) => !!s.closedAt && (!s.reopenUntil || new Date(s.reopenUntil).getTime() < Date.now())

/** 1016 (Ameya, 14 Dec): on RKS an Admin can change a closed booking directly; for everyone else it stays read-only. Matches guard_closed_booking. */
export const bookingLockedFor = (s: Pick<FfShipment, 'closedAt' | 'reopenUntil'>, rksAdmin: boolean) => bookingLocked(s) && !rksAdmin

/** The same check from the two columns alone, for screens (MNR) that have the booking's id but not its FfShipment. Admin = the login's real role. */
export const closedLockedFor = (s: { closedAt: string | null; reopenUntil: string | null }, admin: boolean) => bookingLocked(s) && !admin

/** What a read-only date table says when the booking is closed. */
export const CLOSED_DATES_NOTE = 'This booking is closed, so only an Admin can change its container dates. An Admin can change them directly, or open the booking for edits.'
