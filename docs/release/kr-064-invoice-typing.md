# kr/064-invoice-typing

State: built and tested on a local copy, waiting for approval. Not live.

## What changed
RKS and Kinetic, invoice page:
- Leaving an invoice with typing that is not saved asks first: Keep editing, Save draft and leave, Leave without saving. It works for the back link, tabs, menus, the buttons at the top of the booking, the browser's Back and closing or reloading the tab. Nothing typed, or just saved: no question.
- Item search: THC, DO, OF, BL, IGM find the full names; brackets and commas do no harm; the most likely item is first. Enter takes an item by itself only for the exact name or when one is left.
- A small menu on every line: Change the item (quantity, rate and currency stay), Copy this line, Add a line below, Move up, Move down. A name typed over another item says which item and SAC are still billed.
- Total, the menu and the X stay in sight at the right of the line table. Booking profit: narrower Missing column.
- A discount has its own column on the proforma and invoice PDF. Without a discount the PDF is as before.
- "Make freight invoice" and "Make local invoice" on a booking open the new invoice of that type. Freight: filled from the sell rate on the booking, for Admins and for the person who holds the tick for it.
- "Start from approved rates" (Admins) reads the sell rate typed on the booking.
- The list of invoices shows a placeholder while it loads. An approved proforma says APPROVED PROFORMA, a waiting one WAITING FOR APPROVAL. Take back is not offered on a tax invoice, and a refusal stays readable.

Kinetic only:
- NVOCC: a new freight or local invoice starts with the matching sell lines of Costing. Billed already: they are left out, and a second freight invoice to the same customer is named at once. Buy lines are never read here.
- Finance, new invoice: NVOCC bookings are found by the booking box and open the invoice on the booking.
- The discount heading says it is an amount (INR or USD). Texts about GST on USD, Zoho and the TDS declaration put right.

All companies: the mouse wheel never changes a number box. Several Excel cells pasted in a number box: only the first goes in, and a note says so. Text with several figures ("1250.50 18 9", 12/05) is refused with a sentence, because the browser would join them. An amount below zero is refused where the box does not take one.

## What did not change
No rights, no tax calculation, no number series, no blocking rule, no record. How an invoice is saved is as before.

## Database changes and order
`4030_rates_into_invoice.sql` (undo `4030_undo.sql`): `rks_approved_sell_lines` returns the sell rates per container type; the older rate list is read only when there is none, so freight never stands twice. It can run before or after the website. Until it runs, Make freight invoice opens empty for Admins.

## Functions to deploy
None.

## Tested
Type check. Rule tests: number boxes, item search, sell lines into an invoice, booking buttons, invoice sums, list keys. On a local copy in the browser as Admin and as the invoice maker, RKS and Kinetic, laptop; Kinetic also at phone width. A 48 line PDF over three pages with a discount. SQL: applied, second run refused, undone, applied again.

## Not tested
The PDF of invoices issued before this change (they may be printed from the kept copy). The approval itself was not pressed in the browser; the label was seen on proformas approved before. The placeholder of the list while it loads was not caught in the second check. Take back on a tax invoice right after it was made from an approved proforma. Zoho. Dark mode.

## Undo
Revert the merge commit; run `4030_undo.sql`. Both on their own do no harm.
