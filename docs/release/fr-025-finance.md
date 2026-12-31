# fr/025-finance (Fedrex): Finance laid out and working like RKS Finance

**Status: LIVE, 31 Dec 2026, together with 026.** Siddharth, 31 Dec 2026: "make fedrex finance like this too, if anything additional is in finance for fedrex add those things too" (with a picture of RKS Finance, Overview).

## What changed
1. **/cfs/finance is now a section** with the RKS side menu: Overview, Sales register, Receivables, Purchases, Payables, Office expenses, Bank, Taxes and Form 16A, No-dues certificates, All reports, and for an Admin Profit dashboard and Job order profit. The period, Save view, Excel and PDF stand in the title row. They are the RKS screens themselves on Fedrex's own tables, not copies. Old links (`?s=...`) open the new pages.
2. **Overview:** where the money stands, the four profit cards (Admin), not closed in Zoho, not booked in Zoho on time, security deposits, year-end ledgers, paid here without a bank line (Admin), charts and ageing.
3. **Kept from the old Fedrex Finance:** GST this month and by month, TDS to deposit, bank lines, bills not linked to Zoho, bills waiting for approval, advances in hand, TDS declarations pending, latest payments, profit by job order, R12 to R16, the CFS filter.
4. **New for Fedrex:** office expenses with yearly renewals, no-dues certificates, Form 16A per customer and quarter, the tax rate for profit after tax, 13 more reports.
5. **Who sees what:** Finance as before by `cfs.finance.view`, then each part by the invoice, bill and bank ticks. Office expenses and No-dues have four new ticks nobody holds yet, so they are Admin only until an Admin ticks someone. Profit stays Admin only, in the database too.

Rules: an invoice counts as payable from its own date; days to collect run from the invoice date (0 when paid before the tax invoice). The profit cards count finished job orders only, both CFS together; "Profit so far" counts everything by document date.

## Shared files changed (RKS and Kinetic keep the same behaviour: every branch asks for Fedrex first)
`components/finance/section/`: FinanceNav, Form16aPanel, NoDues, OfficeExpenses, StaffFinance, financeAccess, reports, staffFinanceApi, staffFinanceCalc, ui, fxFinance (new). `components/layout/`: Layout, MyViews, PageExport. `components/list/SaveView`, `components/profit/ProfitCards`, `lib/profitCards`, `lib/zohoBooks`, `lib/accessCatalogue`, `lib/previewReads`, `tests/access/preview-writes.txt`, `package.json` (one test added).

## Database: `3923_fedrex_finance_like_rks.sql`
New: table `cfs_form16a`, functions `cfs_profit_cards`, `cfs_form16a_list`, `cfs_form16a_save`, `_cfs_no_dues_src`, four catalogue keys. Changed to let Fedrex in, nothing else: `office_can_see`, `office_can_use`, `office_renewal_reminders`, `no_dues_can_see`, `no_dues_can_use`, `_no_dues_parties`, `_no_dues_fys`, `profit_tax_rate_set`. It stops if one of them is not the text it expects. Proof: `supabase/proofs/3923_proof.sql`.

## Going live, in order
SQL 3923, then the website. No server function.

## Tested
`tests/cfs/cfs-db.sh` (forward, back, forward, every rule, another company unchanged), `tests/cfs/finance-rows.test.mjs` (new), tsc, access and preview tests, quick release checks. Click-through on a built copy with made-up data: every page as Admin, 13 reports and the refused pages as staff, phone width; an office expense, a Form 16A and a no-dues mark really saved. Not tested: live data, a real phone, uploading a certificate file, RKS and Kinetic Finance by clicking (automatic tests only).

## Undo
The website before it, then `3923_undo.sql`; it stops while a Form 16A is recorded.
