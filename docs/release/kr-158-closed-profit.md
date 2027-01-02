# kr/158: profit from closed bookings, company summary, Profit page (January 2027, changes 4, 5, 6, 16, 25)

RKS and Kinetic, freight forwarding and NVOCC. Stands on `kr/157`; goes live after it.

**What changed**
- Profit counts only closed bookings with their sell and buy in, in the month they were closed. The rule is in the database, so every screen and report follows: Home, Finance, Company report, MIS, customer page, Reports, booking page.
- Freight profit = ocean freight sell less buy, at the USD rate of the closing day. The incentive is never profit. Local profit = local sales less local purchases, counted once both sides are in. Ancillary profit as typed.
- MIS: what is left is the profit of the bookings closed in the month less office and salary costs; before it was the month's sales less the month's bills. Sales and bills of the month are still shown.
- Home: company summary with a period, each figure against the previous month and the same month last year.
- New page `/profit`, Admins only, in the menu of Admins and of the MD view.
- MIS heading: readable again on the light background.

**Database:** 4083 (new functions `company_figures`, `booking_profit_parts`; the older profit functions changed, old bodies kept in `_functions_before`). No edge function.

**Order:** SQL 4082 and 4083, then the website.

**Good to know**
- A closed booking without sell or buy is in no profit figure; the Profit page lists it.
- USD detention, storage and damage on a line's invoice count as local purchases.
- NVOCC: the buy is the slot cost, so a closed booking without it is listed as rates missing.
- Expenses of a date range count whole months.

**Tested:** the SQL suites for bookings, Kinetic profit, SOA, owed and finance on a copy; 4083 and its undo; browser on a copy as an Admin of both companies, in the MD view, on a phone, in dark mode, as staff (no page, no figure, no menu item); PDF and Excel.

**Not tested:** the live site signed in.

**Undo:** revert the merge, then `4083_undo.sql`.
