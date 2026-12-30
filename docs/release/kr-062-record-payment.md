# kr/062: recording payments: dates, references, part payment

From the full test of 28 Dec 2026.

## What changed
- Date box, all three companies and the portal: a typed date that is refused ("Not after ...", "Not a date", a year such as 2162) keeps the saving buttons of that form off until it is put right. Before, the form saved the last good date behind the box. Escape brings the last good date back. Cancel, Close and buttons that only open something keep working. Ctrl+S on a screen with a Save bar waits for the date too.
- Record payment, RKS and Kinetic: more than the balance is said as that, under the amount, and both buttons stay off; a part payment is saved with "Save part payment" and the amount still due is shown; a reference that stands on another payment names those invoices, and a very short UTR is pointed out (amber lines, they never stop the save); if the server does not answer, the payments are read again and the line says so.
- The identical payment (same invoice, reference, amount, day and mode) sent again within ten minutes is refused by the database: RKS, Kinetic, and Fedrex receipts and bill payments.
- Kinetic NVOCC: when papers are missing, the payment panel, the invoice list, Home and the Create Tax Invoice button all name them and open Lifecycle. Before, the button looked ready and the database refused after the question.
- "Format for the customer" (TDS) is filled with what is typed, before the payment is saved.
- Right words when a credit note or a draft is made, confirmed or deleted.
- The same payment advice file can be picked again for the next payment without closing the panel (all three companies).

## What did not change
One transfer over several invoices is still fine. Kinetic's own question for a reason on a repeated reference. Who may do what. Records that are there already.

## Database changes and order
`4028_same_payment_twice.sql`, before or after the website: each works without the other. It replaces check_receipt, rks_tax_invoice_check, cfs_receipt_before and cfs_bill_payment_before.

## Functions to deploy
None.

## Tested
Database test (`tests/payments/d16-same-payment-twice.sql`): RKS, Kinetic and Fedrex, the identical payment refused, another amount, day, reference or invoice taken, voided and older than ten minutes taken. SQL run, refused a second time, undone (the four functions as before), run again. Rule tests for the date box and the reference words. Type check, lint, build, the test list of `npm run check` (three need a live sign-in and were not run: readback, smoke, roles). On a local copy, signed in: the date, too much, part payment and a dropped connection at RKS and Fedrex; papers missing at Kinetic; the date guard on booking, invoice and report screens; the new website before the SQL.

## Not tested
A real bank line, the portal's date boxes, a real phone (a phone-size window was looked at), Ctrl+S with a refused date, and every one of the many forms with a date box (about fifteen were opened).

## Undo
Website back to the release before. Then `4028_undo.sql`.
