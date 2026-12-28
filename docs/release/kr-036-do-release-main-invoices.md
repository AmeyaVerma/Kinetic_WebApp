# kr/036: the DO does not wait for an additional local invoice

Asked on 28 Dec 2026: "let the do be released when the main freight invoice and local invoice is paid for, additional local invoices can wait for sometime", and "same for kinetic".

## What changed
- "DO release to CHA" can be ticked once the freight invoice and the main local invoice are made and paid. An unpaid additional local invoice no longer holds it. A credit note on an additional one does not hold it either.
- Same at RKS, Kinetic freight and the Kinetic NVOCC DO. The customer portal follows the same rule.
- The additional invoice stays owed: outstanding, reminders and closing the booking count it as before. Delivery orders names it under the booking.
- Which one is additional: the invoice type "Additional local". On older invoices without a type, the one with terminal handling is the main one, else the one made first.
- A new local invoice on a booking that has its local invoice already starts as "Additional local". It can be changed. With terminal handling on it, it starts as "Local".

## What did not change
- An additional invoice alone is not "the local invoice is made".
- Ocean freight on an additional invoice, a second invoice typed "Local", and a freight invoice are waited for. At Kinetic, so is a detention, demurrage, damage or repair invoice.
- The Kinetic NVOCC House BL still waits for every invoice.
- An Admin can still release earlier with a reason. Fedrex is not touched.

## Order
SQL 4016 first, then the website.

## Tested
- `tests/payments/do-after-main-db.sql` (RKS freight, Kinetic freight, Kinetic NVOCC) and `tests/payments/bill-type.test.mjs`.
- The Kinetic release rule tests give the same results before and after 4016.
- `4016_undo.sql` gives the same database as before.
- Opened on a local copy: Delivery orders, Lifecycle and the invoice editor, at both companies.

## Undo
Run `4016_undo.sql`, then put the website back to the release before. A DO released meanwhile stays released.
