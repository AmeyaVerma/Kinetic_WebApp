# SIDD notes: final decisions, Part D (DSR and Customer sheet, Invoicing, SOA, Reports, Finance, Approvals/notifications/warnings, Zoho suggestions)

Source: "RKS ERP final decisions" (Siddharth's walkthrough, 14-15 Dec 2026). RKS tenant only unless a line says otherwise.
Branch claude/rks-final-d-284373, started from origin/main 230da1f. SQL range 1160-1179, written only, never run.
Where two decisions conflict, the later one wins. The sidebar/menu file is Part A's and is not touched here.

## DSR and Customer sheet
- Both stay (DSR for us, Customer sheet for customers): done, nothing to change.
- Closed bookings never show in the DSR: done (OpsDsr keepClosed off; this replaces Ameya's 14 Dec "closed stays as CLOSED").
- "ETA Nhava Sheva" becomes "ETA POD": done, both Import and Export read "ETA POD".
- FPOD always shows, even when it equals POD: done (FPOD, else POD).
- Status column (Booked, Sailed, Arrived, Delivered) from the lifecycle, at the end: done (from the booking's stage chip: on the water = Sailed, arrived/at customs = Arrived).
- Remarks column typed on the sheet, carried into Excel and PDF, at the very end: done. New column ff_shipments.customer_sheet_remark (SQL 1160), separate from the DSR's internal remark. Before 1160 runs, remarks are kept in the browser and the page says so. Editing needs the same booking edit tick as the DSR remark.
- Booking No. blank when there is no line booking number: done (line booking number only; the agent's number and the RKS number are no longer used there).

## Invoicing page
- Remove the lone Refresh button, the list updates by itself: done (RKS). Re-reads quietly every minute while the page is open, and when you come back to the tab. Kinetic keeps its button.
- Tiles get one-line sub-text, clicking a tile filters the list: done. Raised this month, Overdue and Waiting for Zoho filter the list by the same rule the tile counts (a chip shows the filter, click it or the tile again to clear). Unbilled bookings have no invoice to filter, so that tile opens its own list of those bookings (each links to the booking's Invoicing tab). The step picker on the Unbilled tile stays, shortened to a "Step" link on the same line.
- Status filter cut to 7 (Draft, Pending approval, Unpaid, Part paid, Overdue, Paid, Cancelled): done. Each invoice falls in one, from its status, due date and the balance left after receipts; Void counts as Cancelled; "Payment awaiting approval" falls in Unpaid or Part paid by balance (no approvals for invoicing). The Status column shows the same word. Pending approval stays in the list as he asked, though no new invoice should reach it now that invoicing has no approvals. Zoho keeps its own column and filter.
- Date filter (This month, Last month, custom range): done, on the invoice date.
- Invoice number opens that invoice with its PDF; booking number opens the booking: done. The number opens the booking's Invoicing tab with that invoice open in its editor (View PDF / Download PDF there); the booking column opens the booking.
- "Bank lines to match" moves to the Receipts and ageing tab: done.
- "Download invoices (CSV)" becomes "Download Excel": done (RKS), same columns, money columns cut for anyone not allowed, as every other Excel download.
- Totals line under the list, filtered totals per currency, Admin only: done (cancelled left out; amount still owed shown beside it where known).
- Not taken: intro paragraph and the Zoho line stay.

## Approvals, notifications and warnings
- Remove Approvals page and menu item: done for the page (on RKS /approvals now goes to Home; Kinetic keeps its page). The menu item is Part A's (nav.ts is theirs).
- Approve or reject from the bell row, reason only to reject: done (Approve, Reject with a reason box, Open goes to the booking instead of /approvals).
- Close request shows what's done: done (invoices raised, how many paid, vendor bills matched in Zoho, documents uploaded) on each close request in the bell.
- Close request waiting over 24h becomes a warning: done (Admin only, urgent).
- Admins close directly, no request: done in SQL 1161 (request_booking_close). Staff with the Close tick now send a close request to the Admins, who get a bell note; this replaces 1016 item 1 (staff closing at once), since the final decisions are later. The person who asked is told in the bell when it is approved or rejected.
- Warnings badge counts only urgent items: done (red count = urgent only; the list still shows all; the Home Warnings tile reads the same number).
- Mark all read: already there, kept.
- Read notifications clear after 30 days: done (SQL 1162 purge_read_notifications, nightly 01:30 IST if pg_cron is on; the bell hides them now).
- Snooze 7 days on a warning row: done (SQL 1162 table rks_warning_snoozes; kept in the browser until 1162 is applied).
- No approvals for any document or invoicing step, only booking close needs approval: done in SQL 1161 for RKS: invoice discount accepted at once, cancel / credit note ref / corrected amount on an invoice applies at once (logged in invoice_changes), INR purchase invoices approved at once. Partly: a purchase invoice with a USD line still waits for an Admin to type the exchange rate (that is the rate, not a yes on the bill). Left alone: staff KYC change requests (1015; personal KYC, not a document or invoicing step), party identity change requests (masters, Part E), and BL amendment requests (Kinetic NVOCC screens only). Already without approval on RKS before this: hold, booking change, reuse, release, vendor bill variance, mark paid.
- SOA for a month not sent by the 10th shows in Warnings: done (Admin only, from the 11th, one line per agent whose last-month statement is not marked sent).

## More automation (Zoho suggestions)
- Zoho vendor bills, suggest the booking by line booking number or BL, staff confirm: done. SQL 1163 (zoho_bill_feed, suggestions, confirm / another booking / Not this one) and a new read-only "bills_sync" action in the zoho-invoice edge function (reads the last 180 days of bills from Zoho; nothing is written to Zoho). Shown on Invoicing > Payables tab as "Zoho bills to match to a booking", with a "Read Zoho bills" button. Confirming records the booking on the Zoho bill only. Needs the zoho-invoice redeploy and Zoho connected (Vault keys) to show anything.
- Zoho payments, suggest marking the invoice paid, staff confirm: done. The per-invoice suggestion was already there (0295); now every waiting one is also listed on Invoicing > Receipts and ageing as "Payments seen in Zoho" with Mark paid / Not this one (SQL 1163 zoho_payment_suggestions_all). Nothing is marked on its own.

## SOA page
- Remove the line under the title (Admin only badge stays): done.
- Step tiles filter: done (click a tile to show only that step; click again or the chip to clear). The tiles now count the chosen month.
- Step dots show names: done (Draft, Matched, Approved, Sent, Settled written on the dots).
- Month picker, default last month: done (24 months back). The Agents and Customers lists show that month's step.
- Agents with no bookings that month greyed at the bottom: done.
- Bookings and Rebate due (USD) columns next to Open balance: done. Both come from the profit engine (fin_agent_profit, 0852) for the chosen month; until 0852 is applied, Bookings falls back to a count by ETD month and Rebate due shows a dash.
- SOA reports becomes a tab next to Agents and Customers: done (/soa?tab=reports; the old /soa/reports link goes there on RKS; Kinetic keeps its page).
- Month's SOA not sent by the 10th shows in Warnings: done (see Approvals section).
- Not taken (his choice): auto drafts on the 1st.

## Finance page
- Home and Overview merge into one Home tab: done. Overview's Zoho statements (P&L, Balance Sheet, Cash Flow) and the profit by month table sit under the Home figures; /finance/overview opens Home. The fin.overview tick still opens Home, so saved ticks keep working.
- Remove the company dropdown, follow the company switch at the top: done for Admin and staff (Admin can no longer pick "All companies" here; switch company at the top instead).
- Remove the Agents tab: done (/finance/agents goes to the SOA page). The fin.agents tick stays in Detailed access but opens nothing now; Part A can drop it from the access screen.
- GP chart shows every month of the financial year as bars: done (April to March, Actual GP beside Estimated GP; empty months show 0).
- Hide "No change against last month" when there's no data: done (no line when there is no figure for last month, or both months are 0).
- Unbilled jobs tile on Home: done (bookings this financial year that sailed with no issued Tax Invoice; opens the Unbilled jobs report for this financial year).
- "Bills not yet matched in Zoho" moves to Payables, Home shows a count tile linking there: done. Someone ticked for that list but not for Payables still sees the list on Home.
- Overdue by customer as amounts by age (0–30, 31–60, 61–90, 90+ days): done (a table per customer in each invoice's own currency, sorted by total; click a customer for their invoices).
- Remove the subtitle line: done.
- Not taken (his choice): hiding Net profit and Bank balance until Zoho is connected.
