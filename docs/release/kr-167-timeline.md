# kr/167-timeline: the timeline of a booking (January change 9)
## What changed
- `TimelineCard` on the MD's booking page and the full Overview, freight and Kinetic NVOCC, Admins only.
- `ChangesCard` on the Lifecycle, for whoever may fill it in: customer confirmed (one date), reasons, own entries.
## Database
SQL 4090: table `booking_timeline` (no direct access), triggers `zzz_timeline` on `ff_shipments` and `bookings`, functions `booking_timeline` (Admins), `timeline_changes`, `timeline_reason`, `timeline_add`, `timeline_remove`. It reads `audit_log` once to take over earlier changes.
## Rules
- A change is never held up: a missing reason stands in amber until typed. Earlier changes are not asked for.
- First filling-in is no change. Changes of one day without a reason are one entry; put back, it goes. A delay is an ETD or ETA moved later.
- The reason of a roll-over of the same day is used. A recorded change cannot be removed; typed entries by their writer or an Admin.
- A fault in the recording never stops the booking from being saved.
## Order
After kr/166. SQL 4090 before the website.
## Tested
Run, undone and run again on a copy; `tests/booking/timeline.sql`; word tests; release suite; browser as Capt. Khurana, an Admin at each company and documents staff; phone width.
## Not tested
Dark mode. Time the take-over of the history needs on live.
## Undo
Revert the merge, then `4090_undo.sql`.
