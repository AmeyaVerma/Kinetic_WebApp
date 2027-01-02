# kr/164-money: Money, Funds and Outstanding ageing (January changes 14, 31, 39)
## What changed
- New page `/money` for Admins of RKS and Kinetic; everyone else goes to Home. Tabs: Invoices and receipts, Funds, Outstanding ageing. Every table as PDF and Excel; a row opens the booking's invoice.
- Funds uses the same sums as the Company report's Funds tab (`fundsOf`), not copies. The agent SOA net is shown on both.
- Home's Outstanding card opens `/money?view=owed`.
- The menu item comes with the menu branch.
## Database
SQL 4089: two reading functions, `money_figures(date)` and `agent_soa_net()`. Nothing stored.
## Rules
- Payables billed: bills in Zoho (not void, not draft), plus files uploaded on a booking that Zoho does not have. One invoice uploaded twice counts once. Files without a readable amount are counted apart and said.
- Agent SOA net: rebate credit on bookings that are not Prepaid, less what the agent paid on Prepaid MBL shipments (the amount typed on the SOA, else the buy). Completed SOA months are left out. Bookings with no MBL terms count in the credit and are named. NVOCC freight collected by an agent is settled in the NVOCC SOA and is not in it.
- Ageing counts from the invoice date, not the due date.
## Order
After kr/163 (SQL 4088).
## Tested
Undo and run again on a copy; `tests/booking/money.sql`; `tests/booking/money-figures.test.mjs`; browser: MD view, Admin at Kinetic, phone, staff sent to Home.
## Not tested
Live data with the real Zoho bills; the PDF and Excel files opened by hand; dark mode.
## Undo
Revert the merge, then `4089_undo.sql`.
