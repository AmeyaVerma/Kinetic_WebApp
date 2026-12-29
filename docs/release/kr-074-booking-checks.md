# kr/074: checks on bookings (duplicates, dates, packages, changing the customer)

Asked on 28 Dec 2026, from the full test. RKS and Kinetic. Nothing new asks a question on a normal save: a possible slip is an amber line beside the field, an impossible value is refused with the reason.

## What changed
Money:
- Closing a freight booking: when an invoice was never made (or the DO or a credit note is open), the database names it and asks for a note. The note box was already there. With a note it closes.
- Kinetic NVOCC: changing the customer, a port or Import/Export after an invoice needs a reason, kept in the history. Freight had this; it now also counts an approved or paid proforma.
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
- Enquiry: Import or Export is filled from the two ports; it can be changed.
- "Add new" stands under the parties that were found, and the small form says when a like name exists.
- A vessel saved more than once shows as one line in the pick list: the record the bookings use. The records are not joined.
- Freight terms can be put right with the same two buttons (Rates window, SOA sheet).

Reading:
- BL check: "Could not be read, check by eye" and "N fields agree, M could not be read" in amber, never "Matches" or "They agree" when little or nothing was read.
- Lane memory and Last bookings on this lane take the same typed rates; a rate not typed says "not entered".
- Vessels counts NVOCC bookings too.
- Kinetic freight, Container info: an amber line when the container is on an open NVOCC booking.

## What did not change
Who may do what. The invoice, tax and number rules. Existing records. A booking with an old odd value can still be saved: only the value being changed is judged. Fedrex.

## Database changes and order
`4040_booking_checks.sql` first or after the website, both work. It changes guard_ff_key_after_invoice, guard_voyage_dates, tick_ff_step, rks_lane_memory, rks_lane_memory_new, _kl_change_lines (the reason shows in the history); it adds booking_money_made, guard_nv_booking_checks, guard_ff_booking_checks, nvocc_boxes_on and the column bookings.edit_reason. It stops by itself if one of the functions is not as expected, and when it was already run.
One side effect: joining two records of the same customer is no longer refused because a freight booking has an invoice.

## Functions to deploy
None.

## Tested
@@TESTED@@

## Not tested
Phone screens other than by width in the code. Real BL files of the shipping lines (the wording is tested on the rules only).

## Undo
Website back to the release before, then `4040_undo.sql` (tried: the database is the same as before).
