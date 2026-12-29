# kr/063: what looks wrong on an invoice is said beside the field

From the full test of 28 Dec 2026. Built, waiting for approval. RKS and Kinetic (freight and NVOCC). No pop-up, and nothing new is refused.

## What changed
In the invoice, while typing:
- Exchange rate: the bank rate and its date stand under the box. A rate below it, or more than 5% over it, is marked. The rate is still typed by hand: invoices are normally a little over the bank rate, so it is not filled in.
- Invoice date: a line when it is in the future, more than 30 days old, or (credit and debit notes) before the invoice it is against.
- A line without a rate says "No rate"; a total of 0 is said under the total.
- GST that is not the usual one (freight 5%, other charges 18%) is said under the box.
- Ocean freight starts with the number of containers of the booking, and says so when the two differ.
- "Still needed: ..." under the buttons instead of only grey buttons.
- USD invoice without an LUT number in Company settings: said at once.
- Customer without a GSTIN: "Not registered for GST: confirm it here" does what Confirm no GSTIN on the party page does, for those who may change a party.
- Bill to: the yellow line "This booking's customer is ..." also on Kinetic NVOCC invoices, also when the booking holds the name as typed text.
- + New, Proforma: removing the booking takes its customer and its untouched ocean freight along, so the next booking brings its own. A customer picked by hand stays.
- A new credit or debit note starts with the customer of the invoice it is against, not the customer of the booking.
- The last box before a tax invoice or note is created shows customer, date and total.

On the approval (SQL 4029): an invoice date in the future or more than 30 days old, and lines without a rate, are listed. With a future date the exchange rate is still compared (with a date from before the first saved bank rate it cannot be). Rates with decimals are written in full (82.5, not 83).

## What did not change
What may be saved, sent, approved or created; the tax and total calculation; numbers; existing invoices; Fedrex screens.

## Database changes and order
`4029_invoice_check_date_rate.sql`. Website and SQL are independent: either may go first. The SQL redefines invoice_check and, for the decimals only, _line_charge_notes, _purchase_buy_note, guard_ff_net_gross, guard_kl_booking_values, kl_weight_problem and lc_for_invoice.

## Functions to deploy
None.

## Tested
- On the local copy, before and after, as a sales user: RKS proforma (wrong date, exchange rate, GST, no rate, 0 total, USD without LUT, phone width), Kinetic NVOCC with a listed customer and with a typed name, Kinetic freight with 10 containers, booking removed and another chosen on RKS and Kinetic, a customer picked by hand that stays, confirming a customer without a GSTIN.
- A proforma sent with all three faults on RKS and Kinetic, and read in the approver's list.
- A credit note really created by an Admin: it went to the customer of its invoice.
- Second check, on RKS and Kinetic freight: a proforma sent, approved by the three approvers and made into a tax invoice through the new box (the payment step was set aside on the copy), then a credit note and a debit note created against it.
- Second check: a booking with ready freight lines removed (customer and lines go), another chosen, also after switching to Local and back; a wrong quantity; an old date; confirming a customer without a GSTIN on RKS too.
- SQL 4029: applied, refused a second time, undone to exactly the old functions, applied again; its own database test for RKS and Kinetic.
- Type check, lint, build, and every test of `npm run check` that runs without a login to the live database.

## Not tested
- `booking/readback`, `smoke` and `roles` tests: they need the live database and a login.
- Sending to Zoho.
- The Fedrex screens.

## Undo
Website back to the release before; `4029_undo.sql`. In any order.
