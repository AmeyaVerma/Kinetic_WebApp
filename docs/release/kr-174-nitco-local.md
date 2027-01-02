# kr/174 A customer's local invoice starts from the last one (January change 11)

## What changed
- New Local invoice on a freight booking of a customer on the list `lc_from_past`: the lines are the charge items and rates of their last local Tax Invoice for the same line, POL and final destination, for this booking's containers and BLs, USD at the ERP's rate of the day. The strip says which invoice they come from.
- No such invoice: nothing is filled, and the strip says for which line and route. No line, POL or destination on the booking: it says which is missing.
- Under the lines: the customer's past local invoices, same route first, each opening in a new tab.
- The check beside the lines compares with that invoice, not with the port's standard charges, so no reason is asked for a rate that is simply the customer's own.

## Database
4096: table `lc_from_past` (no browser access), `lc_past_invoices`, helpers `_lc_place`, `_lc_past`, `_lc_past_on`, `_lc_past_item`, `_lc_past_fill`; `lc_for_invoice` and `_lc_check` changed.

## Rules
- One invoice per booking counts: the one with the most charges. Fewer than three charges, Additional local, drafts, proformas, cancelled and fully credited ones are never copied.
- Per container = the charge was ever billed to them for more than one. From an invoice of one container only, a charge not seen elsewhere is filled once and named to check.
- An older wording ("DO FEES") takes the item of the Invoice items list, because only those can be saved. The rate and SAC stay as last invoiced.
- The freight certificate charge keeps its own rule (4064, 4094): amount last paid.
- On the list: one customer, at RKS and at Kinetic. Kinetic has not invoiced them yet, so nothing is filled there until the first invoice. Companies never read each other's invoices.
- Kinetic NVOCC and every other customer: as before.

## Order
After kr/173. SQL 4096, then the website.

## Tested
`tests/booking/local-from-past.sql` (RKS and Kinetic); on screen as accounts staff at RKS: filled, saved, and a route with no earlier invoice. Kinetic's screen, phone and dark mode not looked at.

## Undo
Revert the merge, then `4096_undo.sql`. Invoices already made keep their lines.
