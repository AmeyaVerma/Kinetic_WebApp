# Track T5: Finance & network (DEV 25, this PC) — branch `redesign/finance`, migrations 0630–0649

Read: `00_MASTER_PLAN.md`; spec section 3; screens 13, 14, 17–26, 30; section 8 (SOA option B, confirmed); section 10 rows for Invoicing, Exchange rates, Customers, Approvals, Master data.

**Branch:** start from `rks-redesign-base` and create `redesign/finance`. Use the colour names from the start. Merge T1-CP1 (`origin/redesign/shell`) when it's pushed.

**Money:** use T4's staff views and `money_visible()`. Until they exist, money blocks render only for `isAdmin`.

**Migrations:** write them, prove each rolled back, then hand them to DEV 24 to apply after Ameya's yes. Or ask Ameya's yes in your own chat.

## Do in this order
1. **14 Rates (Admin only):**
   - Add charge, Use lane rates.
   - Columns: charge, basis, qty, currency, sell, buy, rebate, profit. Totals in INR.
   - The API refuses this tab for staff.
2. **13 Booking invoicing:**
   - Freight invoice (USD, no GST) and local invoice (INR, GST 18%).
   - Columns: charge, qty, rate, amount, cost (Admin only).
   - Push draft to Zoho, Preview PDF.
   - Staff see charge, qty and status only, with "Ask Admin to raise". Accounts sees amounts if ticked.
   - This renders inside T3's Invoicing tab slot.
3. **17 Invoicing:**
   - Three tabs: Invoices, Zoho sync, Deleted. Exchange rates gets its own page or tab.
   - Counts with amounts (Admin and Accounts): unbilled, raised this month, overdue, waiting for Zoho.
   - Staff see counts for their own bookings, no amounts.
   - A document fee of 0: warn in the master and allow typing a fee on the invoice.
4. **18 Exchange rates:**
   - Rate for today (USD, EUR, AED, GBP, SGD), source, Save.
   - History: date, rate, source, entered by (a real name, never "staff"), time.
   - Admin, and Chitra and Sudarshan with the tick, can enter. Others read only.
   - Weekends show a dash. A missing rate today raises a Home alert.
5. **19 Zoho sync (Admin, Accounts if ticked):**
   - Connected account, Push all waiting, Retry failed.
   - Columns: status (Failed/Waiting/Queued/Synced), detail (the reason), last try, Retry.
6. **20 SOA option B (Admin only, cut by RLS):**
   - A hub per company, plus a statement page per party (agent or customer).
   - Months go Draft → Matched → Approved → Sent → Settled.
   - Line matching against the agent's upload. A4 PDF. Mark as sent.
   - Use the existing `soa_*` tables. Customer SOA builds on invoices and `invoice_receipts`.
   - Staff get LockPage.
7. **21 Agents / 22 Agent detail:**
   - Admin list: agent, based in, main contact, bookings this year, open, SOA balance, KYC, Add agent. Staff: no SOA balance, no Add agent; a staff add goes to approval.
   - Detail tabs:
     - Admin: Overview, Bookings, Contacts, SOA, Rebate terms.
     - Staff: Overview, Bookings, Contacts, with bookings, open, containers this year and average transit.
   - Keep the separate Agents master in sync with the Parties Agent tag.
8. **23 Customers:**
   - List: customer, city, open, this year.
   - Detail pane:
     - open, this year;
     - outstanding (INR and USD separately, from ERP issued unpaid invoices; Admin and Accounts);
     - profit this year (Admin);
     - recent activity, top lanes, contacts.
   - **No credit limit.** Staff see the overdue count and average clearance instead of money.
   - Keep the Industry field.
9. **24 Approvals:**
   - Admin: Waiting for you, All requests, Decided. Cards by type (master data, money, booking status) with Approve/Reject. Reject needs a reason that the person sees.
   - Staff: My requests.
   - A new master entry can be used at once and shows Pending until approved.
10. **25 Reports:**
    - Tabs: Volume, Lanes, Customers, Agents, Gross profit (Admin), Team (Admin).
    - TEU per month, import and export. Lane table.
    - Test bookings are excluded. December shows as month to date.
11. **26 Master data:**
    - Groups: Places (ports, terminals, CFS, ICDs), Carriers (lines, vessels, container types, voyages), Parties, Charges.
    - Import CSV. Staff view only, with "Request a new entry".
    - Flag lists with gaps. Show the count per group instead of a "Live" badge.
12. **30 Bin and year close (Admin only):** the Bin keeps anything deleted for 90 days, with Restore. Year close as today, restyled.

## Done when
The build passes, the branch is committed (DEV 24 merges it; no push unless Ameya says), T5_NOTES.md is up to date, and the tracker's "Built" cells are filled in.
