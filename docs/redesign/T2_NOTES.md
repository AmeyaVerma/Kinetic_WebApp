# T2 notes (Duet B, Operations lists)

## Done
- Foundation: `src/components/ops/` (token-only styles, formatters, money-free data loaders, small UI pieces).
- 03 Home: `ops/OpsHome.tsx`, shown for the RKS company (Kinetic keeps the old Home). Admin: counts, Money at risk (Admin only), Needs your attention, SOA status, bookings by stage, documents pending, warnings, USD rate (amber when not today), TEU. Staff: my bookings, arriving this week, free days ending, my requests, My day, bookings by vessel, recently opened. Staff Home sends no money query.

- 04 Bookings: `ops/OpsBookings.tsx`, shown for the RKS company from `FreightPage` (Kinetic keeps the old list). Views All, Mine, Arriving this week, At risk, On hold, Closed, DSR view; filters; columns chooser; Save view and sort saved per person (saved_filters, screen `t2-bookings`); 15 a page; Profit column and query for Admin only; hold reason on hover. Opens the existing New booking (T3).
- 05 Tracker: `ops/OpsTracker.tsx`, shown for the RKS company from `TrackerPage`. A list with views All live, Imports, Exports, Not updated in 7 days, On hold; "n of N" and next step from each booking's own step list and its ticks; staff start on "Only mine"; container numbers on hover; the existing lifecycle ship kept as is.

- Merged T1-CP1 (Duet A, `claude/project-thread-4bevsv`). T2 screens now draw with T1's PageHeader, Card, StatCard, Chip, Tabs, AdminOnlyTag, DataTable and formatters (through the thin `ops/ui.tsx` and `ops/format.ts`).
- 06 Free days: `ops/OpsFreeDays.tsx`, shown for the RKS company from `DetentionPage` (line slab rates kept below it for an Admin). Counts, tabs, per-container rows with the last free date; exposure for Admin and Accounts only, "Picked up" for staff; Chase and Plan per container (needs 0612).
- 33 Hold: `ops/HoldBookingModal.tsx` (reason required, note, hold until; Admin holds, staff send the existing approval). Opened from the Hold button on Bookings rows. T3 can import it for the booking page.
- 34 Close: `ops/CloseBookingModal.tsx`. Checklist from the booking's mandatory documents (import: MBL, HBL, DO, offloading letter), all invoices raised, payment received (counted by status, no amounts) and the server's own blockers. A missing document needs a reason and only an Admin can close then; staff send for approval (`request_booking_close`). Opened from the Close button on Bookings rows.
- 35 DSR: `ops/OpsDsr.tsx`, shown as the DSR view on Bookings. Customer picker (one entry per customer whatever the capitals), open bookings by ETA; columns booking, their ref, containers, vessel, from, ETA, status, remarks; Columns chooser saved per person (`t2-dsr`); Download Excel (needs `dsr.download_xlsx.use`, same branded sheet as the old DSR). Email to customer is shown but switched off, since nothing sends from the ERP yet. No money column for anyone.

## Not done
- Nothing from T2's list. 35 DSR is done (see above).

## DB requests (files only, not applied)
- 0610 `ff_shipments.created_by` (for "Mine"). Until applied, "Mine" = bookings whose last step I ticked.
- 0612 `ff_free_day_actions` + `rks_free_day_action`: Chase and Plan on Free days. Until applied, the buttons say the update is missing.
- 0613 `hold_until`, `hold_note` on ff_shipments + `rks_hold_booking` (Admin holds, staff request) + team notice. Until applied, the modal uses `set_ff_flag` / `request_booking_hold` with the note and date in the reason, and nobody is told.
- 0611 `rks_free_days_staff`: free days without money, for staff. Until applied, staff see "List not ready yet".
- 0614 `rks_detention_tracker` limited to Admin and Accounts (old finance role, or the `home.cards.money` tick); everyone else gets no rows. Free days uses the same rule on screen. Until applied, the function still answers everyone, but the screens only call it for Admin and Accounts.
- 0615 `approve_booking_hold` also copies the request's hold-until date and note onto the booking (needs 0613 first). Until applied, they stay in the reason text only.

## Questions (answered by Ameya, 11 Dec 2026)
- Limit `rks_detention_tracker` to Admin and Accounts? Yes: 0614.
- "Unbilled shipments" = sailed or later with no tax invoice? Yes, kept as built.
- Documents pending (`/freight?view=docs`) as a note above the Bookings list? Yes, kept as built.
- Approving a staff hold copies the hold-until date and note onto the booking? Yes: 0615.

No open questions.
