# Booking pending: no delivered or on-hold bookings (21 Dec)

Siddharth, 21 Dec, on a screenshot of Bookings > Booking pending showing RKSF2627000034 (On hold) and RKSF2627000009 (Delivered):
"remove this from booking pending", then "Both".

Change: `lineBookingPending` in `src/components/ops/data.ts` now also drops bookings that are on hold (`onHold`) or whose status chip
is Delivered (`chipOf(b).kind === 'delivered'`, which also covers Closed). The same helper feeds the Bookings tab and its count, the
Journey card count on Bookings, and the Admin Home "Line booking no. missing" card, so all three stay in step.

No booking data changed. No SQL.
