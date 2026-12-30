# kr/074: checks on bookings (duplicates, dates, packages, changing the customer)

Asked on 28 Dec 2026, from the full test. RKS and Kinetic. Nothing new asks a question on a normal save: a possible slip is an amber line beside the field, an impossible value is refused with the reason.

## What changed
Money:
- Closing a freight booking: when an invoice was never made (or the DO or a credit note is open), the database names it and asks for a note. The note box was already there. With a note it closes.
- Kinetic NVOCC: changing the customer, a port or Import/Export after an invoice needs a reason, kept in the history. Freight had this; it now also counts an approved or paid proforma, and the reason is kept and shown in the History (before, it was asked and then lost).
- Admins only: a sell below the buy is said in New booking (Rates and Review), on the Rates tab and in the Rates window, with the loss a container and in all. The save goes on. Staff see nothing of it.
- Slot cost: a clear amber line when the rows count more boxes than booked.

Dates, packages, counts:
- ETA more than 180 days after ETD is refused; 91 to 180 days is an amber line. A cut-off after the ETD is an amber line. The other bookings on the voyage are named beside its dates.
- NVOCC: far years, arrival or DO before the sailing, IGM more than 60 days before the sailing, minus measurement and packages under 1 are refused.
- A date box that still holds something that is no date stops the save, so nothing is dropped without a word.
- "1.5" containers is 1, said beside the box, never 15. A minus rate is said, and New booking does not go on with it.

Filling in and duplicates:
- "Last booking for this customer" reads the database for the picked customer (it was empty on a fresh page). Admins have it in the NVOCC form too.
- Review of New booking: one amber line with a link when an open booking has the same customer, ports and dates.
- Export from a foreign port, or Import to one, is said at the port and not at Confirm.
- Enquiry (RKS and Kinetic): Import or Export is filled from the two ports; it can be changed.
- "Add new" stands under the parties that were found, and the small form says when a like name exists.
- A vessel saved more than once shows as one line in the pick list: the record the bookings use. The records are not joined. The Roll over box uses the same list.
- Freight terms can be put right with the same two buttons (Rates window, SOA sheet).

Reading:
- BL check: "Could not be read, check by eye" and "N fields agree, M could not be read" in amber, never "Matches" or "They agree" when little or nothing was read.
- Lane memory and Last bookings on this lane take the same typed rates; a rate not typed says "not entered".
- Vessels counts NVOCC bookings too.
- Kinetic freight, Container info: an amber line when the container is on an open NVOCC booking.

## What did not change
Who may do what. The invoice, tax and number rules. Existing records. A booking with an old odd value can still be saved: only the value being changed is judged. Fedrex.

## Database changes and order
`4040_booking_checks.sql` first or after the website, both work. It changes guard_ff_key_after_invoice, guard_voyage_dates, tick_ff_step, rks_lane_memory, rks_lane_memory_new, rks_booking_history_detail, _kl_change_lines (the reason shows in the history); it adds booking_money_made, guard_nv_booking_checks, guard_ff_booking_checks, nvocc_boxes_on, the column bookings.edit_reason and one more word (invoiced) allowed in ff_edit_log.gate. It stops by itself if one of the functions is not as expected, and when it was already run.
Approving, declining or joining a master entry, joining two customers and the automatic filling from the BL keep the old rule (only a final invoice counts), because those screens have no box for a reason.

## Functions to deploy
None.

## Tested
On a copy of the database, in the browser, with the old and the new website on the changed database.
- RKS, Admin: New booking from start to Review (wrong ETA year, foreign export port, 1.5 containers, minus packages and rates, loss, same job named), closing with nothing billed, New booking confirmed, Rates tab, Lane memory, enquiry, linking a booking to a customer in the Customers list, BL check with files that cannot be read.
- RKS, MD: Rates window (loss, total, terms changed and changed back, typed rates kept), SOA sheet terms.
- RKS, staff: New booking to Review (no loss, buy or sell shown), a port changed on a booking with an approved proforma (reason asked, saved, in the history).
- Kinetic, Admin and MD: NVOCC and freight New booking to a booking number, Rates tab and Rates window, enquiry, closing a freight booking, slot cost, Vessels.
- Kinetic, staff: NVOCC dates, packages, customer change with a reason, a normal save; freight packages, customer change, a container that is on an NVOCC booking.
- Database: 23 rule tests (tests/booking/checks-db.sql); run, second run refused, undo gives back the same database, run again; undo with a reason kept meanwhile.
- Test suites booking, savefeedback, nvlist, kinetic, lifecycle, home, access, soa and invoice pass; type check clean.

## Not tested
Phone screens. Real BL files of the shipping lines (tested with made-up ones). The dark screens were not looked at. Joining a new master entry was tested in the database, not in the browser.

## Undo
Website back to the release before, then `4040_undo.sql` (tried: the database is the same as before).
