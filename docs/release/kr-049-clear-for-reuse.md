# kr/049: Clear booking for reuse

Asked on 28 Dec 2026: "in addition to reuse, you can add an option for clear booking for reuse so users dont get confused".

## What changed (RKS)
- More menu of a booking: "Clear booking for reuse", under "Reuse booking". It asks "are you sure" and why.
- The booking is emptied at once, the number stays, and the booking is on hold as "Number free to reuse". Reuse booking fills it later.
- The old details, documents and mails stay under Previous use, as with Reuse booking.

## Who and when
The same tick ("Reuse booking") and the same checks as Reuse booking: not with an issued invoice, a BL, a sailed or closed booking.

## What did not change
Reuse booking and Hold booking. Kinetic: a Kinetic number is never used again, so the choice is not there. Fedrex.

## Order
SQL 4023 first, then the website.

## Tested
On local copies: cleared, then reused, both listed in Previous use; no reason, a second clear and an empty reuse are refused; a second run of 4023 refused; the undo gives the old function back.

## Undo
Website back to the release before, then 4023_undo.sql. Bookings already cleared stay cleared; their old details stay in Previous use.
