# kr/159 Rates page

Built by Kin/Rks Dev, from `kr/158`. January 2027 document, changes 7, 15, 17 and 33. RKS and Kinetic, freight forwarding and NVOCC. Admins only.

## What changed
- New page `/rates`: rate history by POL, POD and customer (USD per TEU, a 40' is two TEUs), and the buy over time from a POL with one line for each shipping line.
- `/rates?view=missing`: every booking without a sell or a buy, closed ones first, typed per container and saved in the row. A buy can be typed only while it is blank and is locked after the save.
- `/rates?view=quote`: last sell to the customer, latest buy of each line, ocean freight at target = buy + target margin, final sell = ocean freight + incentive. A copied quote holds the final sell only.
- "Rates" in the menu; the "Fill rates" links of the summary, Home and the Company report open the missing rates table.
- Days are written as 15 Jan 2027 in the PDF and Excel of these tables.

## Database
`4084_rates_page.sql`: table `admin_figures` (target margin and later figures; no direct access), functions `admin_figures_read`, `admin_figure_save`, `rates_board`, `rates_fill` and their helpers. Nothing existing is changed.

## Order
After `kr/157` (SQL 4082) and `kr/158` (SQL 4083): SQL 4084, then the website.

## Tested (copies only)
Database: staff refused, company walls, locked buy, stale version, negative figures, NVOCC sell, incentive and slot cost; run, undo, run again. Browser: RKS and Kinetic, Admin and MD view, phone; saving a missing sell and buy, the lock question, PDF and Excel, staff sent to Home.

## Not tested
Live data. The "Make quick booking at this sell" button comes with the quick booking branch.

## Undo
Revert the merge commit, then `4084_undo.sql` (kept figures go to `_data_before_4084_undo_figures`).
