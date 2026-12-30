# kr/066: what customers owe, one rule and one figure everywhere

Built on 28 Dec 2026 from the full test. The rule: approved unpaid proformas and tax invoices count. Rejected, deleted, draft and never approved ones do not. Old Kinetic drafts count as paid. Credit notes come off.

## What changed
RKS and Kinetic:
- Home, Finance, Receivables, Invoicing, its reports, the customer page and the Company report use the same rule. A proforma without approval stands apart, on a line "Not counted" with the reason, and is never called overdue.
- Status words on proformas: Not sent for approval, Pending approval, Rejected, Unpaid, Overdue, Part paid, Paid.
- Invoicing list: the balance of a proforma, currency beside the total, Indian commas, and "No payment entered here" where an invoice is marked paid without a payment.
- Customer page: Overview, Account, Ledger and statement give one balance after payments, TDS and credit notes. Unpaid proformas stand beside it.
- New booking, Customer check: tax invoices, proformas and those not counted, each on its own line. New booking opened from the search has the customer filled in.
- Links on Home open the list behind the figure.
- Finance tables show dates as DD/MM/YYYY; the downloads are as they were. Days to collect says what it is counted from.
- RKS booking, Invoicing: profit says "Not complete" and what is missing while a line invoice has no amount. The costing card lists the line and vendor invoices.
- A line "Freight certificate charges" is no longer taken for ocean freight.
- Files and "today" go by the India date after midnight.
- The MD's approval screen still shows what the customer owes besides the proforma that waits.
- Statements of account read every invoice, also past 1,000.

Kinetic only:
- The MD's booking page says Paid for paid invoices, and why a proforma is not owed yet.
- "1 on NVOCC not shown to you" where a person may not see NVOCC amounts.

## What did not change
No invoice, payment, number, tax or booking step is changed. No right is changed. The figure for what we owe vendors is not touched.

## Database changes and order
`supabase/migrations/4032_owed_one_rule.sql`, before or after the website: the new screens leave the new lines out while the database is old, and the old screens read the new database.

## Functions to deploy
None.

## Tested
On a local copy with masked data: apply, second apply refused, undo, apply again. `tests/finance/owed-rule-db.sql`, `tests/kinetic/owed-db.sql`, `tests/invoice/outstandingByCustomer.run.mjs`, the home, kinetic, mnr, portal, soa, ledger, reports, morning, export and health tests, type check, build. `tests/finance/rks-figures-db.sql` and `tests/payments/db.sh` (one check about uploaded files fails on the copy with and without 4032). In the browser at RKS as Admin, MD, Accounts, Documents and Operations, at Kinetic as Admin, MD, Accounts and Documents. A payment recorded on a tax invoice brought every figure down by the same amount.

## Not tested
Live Zoho. Fedrex has no invoices in the copy.

## After the release
Old RKS proformas from before the three approvals were never sent for approval, so they leave the total until somebody sends them. They stand on the line "Not counted".

## Undo
Website back to the release before. Database: `supabase/migrations/4032_undo.sql`.
