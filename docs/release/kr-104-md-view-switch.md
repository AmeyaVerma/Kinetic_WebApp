# kr/104 MD view: switch, bookings with rates, invoices cross-checked

RKS and Kinetic. SQL 4058 first (undo: 4058_undo.sql), then the website: the sign-in reads the new column.

- "MD view" / "Normal view" in the name menu for the two Admins named by siddharth (`memberships.md_switch`). Who has the MD view all the time keeps it. Screens only, no right changes.
- Bookings in the MD view: sell, buy, payable to line, rebate, incentive and profit of each booking; NVOCC: sell, slot cost, other buy and margin.
- One tap opens the booking: money, shipment, rates (edited in place) and "Sales and purchase invoices, cross-checked": each charge billed to the customer beside the same charge billed to us, and what is missing or too low. Admins only.
- "Open full booking" opens the whole booking as staff see it.

Checked: run, second run refused, undo, rerun; `tests/invoice/match.test.mjs`; quick suite green; the item shows only for the two; staff see no cross-check; desktop and phone; both companies.
Rollback: website back to the previous release, then 4058_undo.sql.
