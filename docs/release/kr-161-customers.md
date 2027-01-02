# kr/161 Customers

Built by Kin/Rks Dev, from `kr/160`. January 2027 document, changes 18, 19, 20 (totals per customer), 22, 23, 32 and 40. RKS and Kinetic. Admins only.

## What changed
- `/customers` for an Admin is now the figures page: all customers of a period, the dropping ones named on top. The list of parties is at `/customers?list=parties` ("All parties"); staff get it at `/customers` as before. `/customers/:id` is unchanged.
- `/customers?c=<customer>`: the scorecard. `/customers?view=credit`: credit limit and credit days.
- Profit page: bookings of one customer can be opened from "Bookings" by customer. A booking that has only the customer's name takes the link of the one customer with exactly that name.

## Database
`4086_customer_figures.sql`: functions `customer_figures(date)`, `customer_terms_save(jsonb)` and the helper `_party_by_name`; `admin_figures` also takes `credit_limit`.

## Rules
- Payment days: from the proforma (or the invoice when that is earlier) to the last receipt, for invoices paid in full.
- Dropping or rising: more than 10% against the period before, the same number of days; for a year, the last 90 days against the 90 before.
- The credit limit only marks a customer. It is kept apart from `customer_accounts.credit_limit`, which can stop a booking and can show in the portal. The credit days are `parties.credit_limit_days`, which set the due date of new invoices.

## Order
After `kr/157` to `kr/160` (SQL 4082 to 4085): SQL 4086, then the website.

## Tested (copies only)
Database: staff and the third company refused, company walls, part payments, a voided receipt, incentive before and after closing, limits saved all or none; run, undo, run again. Browser: RKS and Kinetic, MD view, Admin, staff, phone, dark.

## Not tested
Live data. Customers of enquiries: no enquiry is recorded yet.

## Undo
Revert the merge commit, then `4086_undo.sql` (typed limits go to `_data_before_4086_undo_limits`; credit days stay on the customers).
