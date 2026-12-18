# Kinetic sweep fixes (branch kinetic-sweep-fixes)

Item numbers are from the sweep fix list. Nothing here is pushed, merged, deployed or applied to the database.

| # | Status | Note |
|---|--------|------|
| 1 | fixed | Home list and MSDS links open the booking by its number; the booking page also accepts the database id. |
| 2 | fixed | Payables NVOCC links use the booking number. |
| 3 | fixed | Kinetic Home freight cards open Free days tracking on Freight jobs, filtered (ending soon / over). |
| 4 | fixed | Home NVOCC tiles open the NVOCC list filtered (?show=open, water, arriving) with a "Show all" link. |
| 5 | fixed (already) | Freight detail already accepts the KLF number or the id. |
| 6 | fixed | The store no longer starts with demo bookings; non-uuid depot and surveyor ids are not sent to the database. |
| 7 | fixed | NVOCC Volume reads bookings itself; Fleet by port reads the box list. |
| 8 | fixed | Kinetic Overview tab labelled "Freight overview"; month columns sort by date (shared table, correct for all). |
| 9 | fixed | Unbilled count adds NVOCC bookings with no Tax Invoice (Kinetic only); Step button hidden on Kinetic; "nothing issued yet" wording. |
| 10 | fixed | USD rate read from the saved exchange rates, not 84. |
| 11 | fixed | Zoho 503 when Zoho is not connected is no longer a page error; Payables says Zoho is not connected. |
| 12 | fixed | Draft says "Stopped at step N". |
| 13 | fixed | Freight route shows port names on both sides (Kinetic only). |
| 14 | fixed | Next action shown once on Kinetic freight jobs. |
| 15 | fixed | Booking column only when any box has a booking; "On vessel to <port>"; days blank when the start is unknown or before import. |
| 16 | fixed | "(P6, P7, P10)" removed. |
| 17 | fixed | Box balance plan falls back to the box list when the balance read is empty; CSV works. |
| 18 | fixed | No "depot moves" wording; empty board explains why. |
| 19 | fixed | DO desk leaves closed/cancelled out of Arriving; fills Consignee and Arrived. |
| 20 | fixed / needs data | Send CRO only for open bookings. Fleet by port shows 0 available until boxes have a current state. |
| 21 | fixed | No next step on a closed booking. |
| 22 | fixed | The two "Document details" cards are now "Shipment details for documents" and "Product details for documents". |
| 23 | fixed (part) | Container info and Rates are read only on closed/cancelled Kinetic NVOCC bookings. Invoicing left open on purpose: detention and M&R may still be billed after close. |
| 24 | fixed | Kinetic Documents tab: one checklist (old 13-row list removed there) and only this direction's document cards. |
| 25 | fixed | "Loading booking…" until bookings are read. |
| 26 | fixed | Booking Overview: cost (buy) Admin only for every company; on Kinetic the Money block needs the invoices view tick. |
| 27 | fixed | Latest update date in dd/mm/yyyy HH:mm IST; Rates guarded for non-Admin on the old tab path too (Kinetic tabs already hid it); no hand-set status dropdown on Kinetic NVOCC. |
| 28 | fixed (SQL file only) | supabase/migrations/1390_kl_booking_status_closed.sql (+ _proof, _undo), not applied. The app also treats a done Close step as Closed meanwhile. |
| 29 | fixed | Add member shows the active company's name. |
| 30 | fixed (Kinetic) | Kinetic "not switched on" notes no longer show SQL file numbers. RKS-only screens and the shared group report left as they are. |
| 31 | fixed (part) | "Download M&R (CSV)". MNR (box tracking) and M&R (repairs) are two different modules, so the names were not merged; needs Siddharth's pick if one word is wanted. Fetch logic untouched. |
| 32 | fixed | "Free days & D&D" everywhere on Kinetic; M&R says "Waiting for Admin". The sign-up tab in Users (shared) left as "Waiting approval". |
| 33 | fixed | Release column says "Unknown" when the release check is missing or fails. |
| 34 | fixed | M&R shows $ for USD, ₹ for INR, otherwise the currency code. |
| 35 | fixed | Kinetic freight job not-found text and an empty state on the freight list (table and phone). |
| 36 | fixed | M&R tracking tab button uses theme colours (dark mode). |
| 37 | fixed | "Download agent settlement (CSV)". |
| 38 | fixed | Space under the last row wherever the Report a problem button shows. |
| 39 | fixed | A session the server says has ended signs out locally and shows sign-in, not "No company access". A network failure does not sign anyone out. |
| 40 | skipped | Header layout (F-L4) needs the screenshots to know what is wrong; the same-title cards are item 22. |

Checks: tsc, oxlint (warnings only, none new), vite build and the 12 offline tests pass. tests/booking/readback, smoke and roles need live credentials (readback also fails on main for that reason) and were not run.
