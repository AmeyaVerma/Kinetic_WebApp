# T2 notes (Duet B, Operations lists)

## Done
- Foundation: `src/components/ops/` (token-only styles, formatters, money-free data loaders, small UI pieces).
- 03 Home: `ops/OpsHome.tsx`, shown for the RKS company (Kinetic keeps the old Home). Admin: counts, Money at risk (Admin only), Needs your attention, SOA status, bookings by stage, documents pending, warnings, USD rate (amber when not today), TEU. Staff: my bookings, arriving this week, free days ending, my requests, My day, bookings by vessel, recently opened. Staff Home sends no money query.

## Not done
- Bookings, Tracker, Free days, Hold, Close, DSR (in that order).

## DB requests (files only, not applied)
- 0610 `ff_shipments.created_by` (for "Mine"). Until applied, "Mine" = bookings whose last step I ticked.
- 0611 `rks_free_days_staff`: free days without money, for staff. Until applied, staff see "List not ready yet".

## Questions
- `rks_detention_tracker` is granted to every signed-in user and returns money. Should the database limit it to Admin and Accounts? (The new screens never call it for staff.)
- "Unbilled shipments" counts bookings that have sailed or later with no tax invoice. Is that the right rule?
