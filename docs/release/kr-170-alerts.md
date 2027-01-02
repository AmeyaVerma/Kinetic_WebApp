# kr/170-alerts: Alerts page, exceptions only (January change 34)
## What changed
- `/alerts` (`src/pages/rks/AlertsPage.tsx`), rules in `src/lib/alerts.ts`; opened from a line under the heading of the Company summary on an Admin's Home. No menu item; Home stays lit.
## Database
None. It uses what kr/157, 159 and 161 added: `line_over_payable`, `admin_figures` (key `margin_floor`), `customer_figures`.
## Rules
- Below the margin floor: open bookings with both rates in whose freight profit per TEU is under the floor. An Admin sets the floor on the page; without one nothing is checked and the card says so. Closed bookings are not listed.
- No booking in 30 days: a customer who booked in the last 12 months, counted by name, so a second record of the same customer does not raise it.
- Outstanding over the credit limit: as on Customers > Credit. A list without rows is not shown.
- Admins of RKS and Kinetic only; everyone else goes to Home.
## Order
After kr/169.
## Tested
`tests/booking/alerts.test.mjs`; release suite; browser as Admins at both companies, documents staff, phone width and dark mode.
## Undo
Revert the merge. A floor already typed stays in `admin_figures` and is used by nothing.
