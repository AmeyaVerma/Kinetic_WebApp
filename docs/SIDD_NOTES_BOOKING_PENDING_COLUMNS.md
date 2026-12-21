# Booking pending: its own columns (Siddharth, 21 Dec)

His ask: show the booking no. instead of HBL no., line instead of vessel, remove ETD, ETA, status and next step; add shipper, consignee, line and the date the booking was added.

- Only the Bookings > View "Booking pending" list changes (`pendingColumns` in `src/components/ops/OpsBookings.tsx`). Every other view keeps its columns.
- Columns: Booking no. and customer, Route, Shipper, Consignee, Line, Containers, Added on.
- "Booking no.": every row in this list has no line booking no. yet (that is the list's rule), so the column shows the agent's booking no. (`agent_booking_no`).
- Added on = the booking's created date.
- The Columns chooser for this view is saved under its own screen key `t2-bookings-pending`, so a hide chosen on the main list can't hide these.
- The rule that drops delivered and on-hold bookings from this list (SIDD_NOTES_BOOKING_PENDING_FILTER.md) is unchanged.
- 21 Dec, later (his words: "remove the agent bookingn no. as well"): the Agent booking no. column is removed; it was blank on every row.
