# kr/048: an Admin allows a customer past the KYC block for 10 days

Asked on 28 Dec 2026: "i am the admin why cant i approve 30 days? change it to 10 days and allow me to allow".

## Why the button was grey
RKS and Kinetic asked for a reason of 10 letters or more; the reason typed was shorter, and nothing on the page said so.

## What changed (RKS and Kinetic)
- **Allow for 10 days** in place of 30, everywhere it shows: the red line on a booking or invoice, the customer's KYC card, the KYC approvals staff ask for, and the messages.
- A short reason is enough (3 letters).

## What did not change
- Only an Admin can allow it. Who, why and until when stay on record, and it ends by itself.
- A go-ahead already given keeps its end date. Fedrex keeps 30 days.

## Order
SQL 4022 first, then the website.

## Tested
Type check, build; 4022 on local copies, a second run refused, the undo gives the old functions back; allowed as an Admin with the reason "Admin": 10 days, and 2 letters refused.

## Undo
Website back to the release before, then 4022_undo.sql.
