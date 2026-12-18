# RKS Finance section: notes

Admin only, RKS only. Route `/finance/*` (guarded by `FinanceGuard`: no Admin, a "view as" or "preview as" of another role, or
Kinetic/Fedrex goes to `/home`). Menu item "Finance" under FINANCE in the RKS side rail, `adminOnly` so no staff role sees it.
Code: `src/components/finance/section/`. No SQL in this change (no file in 0880–0889 was needed).

## Files

- `financeApi.ts`: the typed interface. Every profit, GP, rebate, exchange and sales-total figure comes from `engine.*` and nowhere
  else. Plain lists already on file (receivables, proformas, vendor bills, unmatched bills, unbilled jobs, a booking's documents)
  are read live with named columns only.
- `financeFilters.ts`: company, period and INR/USD in the address (`co`, `p`, `from`, `to`, `cur`), and the click-through helpers.
- `ui.tsx`: feed states ("Waiting for the profit engine", "Needs Zoho", other company, error), money, tiles, the sortable table
  with Excel/PDF/CSV (reuses `reports/ops/exportReport`).
- `FinancePage.tsx` (menu, filters, routes), `FinanceHome.tsx` (owner dashboard), `screens.tsx` (menu screens), `reports.tsx`
  (Finance reports), `drill.tsx` (bookings behind a total; one booking's invoices, bills and profit).

## Wiring the profit engine (migrations 0850–0852)

The `engine` object in `financeApi.ts` now calls the engine's functions over RPC (`fin_booking_profit`, `fin_profit_by_month`,
`fin_sales`, `fin_agent_profit`, `fin_rebates`, `fin_gp_per_teu`, `fin_fx_gain_loss`, `fin_leakage`, `fin_cash_forecast`,
`fin_margin_alerts`, `fin_agent_scorecard`, `fin_customer_profit`, `fin_owner_figures`, `fin_unmatched_bills`, `fin_unbilled_jobs`).
If a function is not on the server yet (PostgREST PGRST202 or Postgres 42883), the call answers "waiting" and the screen shows
"Waiting for the profit engine"; the bills-not-matched list, unbilled jobs and the owner's overdue figure fall back to the plain
reads below. Every engine amount is a `Money` (one INR total, the USD figure for the switch, the USD part, and how many lines had
no rate). The screens never work out profit themselves.

## Assumptions and open questions

- "Matched in Zoho" for the "Bills not yet matched in Zoho" list = the bill has a Zoho bill number and its Zoho status is past
  Draft. The engine's own rule should replace this once it exists.
- Receivables list shows issued Tax Invoices and Debit Notes not yet paid; it does not net part-receipts or credit notes (the
  engine does). Amounts stay in each document's currency; ₹ and $ are never added together outside the engine.
- Payables: vendor bills with status Entered, Matched or Variance. Bills have no due date in the ERP, so "payables due this
  week" waits for the engine or Zoho.
- Unbilled jobs: bookings created in the period that have sailed (or have no ETD) with no issued Tax Invoice.
- Bank balance, P&L, Balance Sheet, Cash Flow, Taxes and TDS show "Needs Zoho" until Zoho Books is read.
- Company filter: plain lists read only the open company (RLS); other companies and "All" show a note until the engine reads
  across companies.
- The old overdue-invoices view now lives at Finance › Reports › Cash and collections. The RKS Home "Overdue receivables" tile
  still opens Invoicing; Ameya to decide whether it should open Finance instead (Admin only, so staff would still need Invoicing).

## The M9 profit engine (0850–0852, written, not run)

Apply order: 0850 → 0851 → 0852 (then the SOA files). Each has a `<number>_proof.sql` that runs as a real RKS Admin on 3 real
RKS bookings picked at run time, inside BEGIN … ROLLBACK. The function list, inputs and outputs are at the top of each file.

Choices made (simplest safe option; each is in one place so a DEV can change it):

- **Paid to line** did not exist. 0850 adds `ff_agent_rates.line_paid_rate`, filled as buy + rebate so every existing rebate is
  unchanged, and a trigger keeps the two in step (the booking's Rates tab still saves buy and rebate; the SOA saves paid to line).
  Question for Siddharth: is "paid to line" always ≥ buy? A negative rebate is stored as 0.
- **Estimated** = the booking's agent rates × containers of each type: sell − buy + rebate (same as the booking money card and SOA).
  **Actual** = issued TI/DN line nets (before GST, after discount) minus CN, less bills matched in Zoho. The rebate is shown beside
  it, not added, because the agent's monthly rebate debit note is itself an issued document once raised.
- **Issued** = locked in the ERP, or brought in from Zoho and past Draft there. **Matched in Zoho** = a Zoho bill id exists and its
  Zoho status is not Draft or Void (`fin_bill_matched`).
- **Rates**: `fx_rates` for that company, that day, that currency only. Revenue at the invoice date, bills at the bill date,
  estimates at the booking's profit day (else the day it was made), receipts at the receipt date. Missing → `no_rate` count and
  the line is left out of the INR total. `usd_rate_on` is not used (it carries rates forward).
- **Profit month** = first issued Tax Invoice's month, else the ETA (`pod_eta`) month. Neither → on Leakage as "No profit month".
- **Customer** = the invoice party with the most revenue; customer profit shares the booking's cost and TEU by revenue share.
- **Prepaid** (MBL freight terms, else freight terms = Prepaid) → no rebate, in the engine and the SOA.
- **The agent** of a booking is `ff_shipments.agent_ref` (the same link the SOA's bookings tab uses).
- **Exchange gain/loss**: receipts in the invoice currency × (receipt-day rate − invoice-day rate); paid USD bills × (bill-day rate −
  payment-day rate). Part-paid bills have no payment date in the ERP, so only fully paid bills count.
- **Net profit** stays null until Zoho overheads are read.
- Speed: the screen functions each run the one calculation again. Fine for RKS volumes; if a screen is slow a DEV can add a
  materialised view in 0880–0889 without changing any function's output.

## Agent SOA from the bookings (#25, 108, 109, 111, 112, 118) — SQL 0853

- **Where:** Agents > SOA > a month > Bookings tab (`src/pages/soa/SoaBookingsTab.tsx`). It reads `agent_soa_month` and `agent_soa_month_total`. Until 0853 is applied, the old browser-side list shows instead.
- **Item numbers:** 108, 109, 111, 112 and 118 are not described anywhere in the repo. Our guess:
  - 25 is the rows from the bookings.
  - 108 is the month total = the debit note.
  - 109 is extra charge rows.
  - 111 is prepaid rows with narrated paid-to-agent lines.
  - 112 is Admin-only money.
  - 118 is the Excel download.
  - Question for Ameya: please confirm.
- **Month:** a booking belongs to the month of its booking date (IST), the same rule as the old SOA tab (Siddharth, 7 Dec). It is not the profit month (R6). Question: should the SOA follow the profit month instead?
- **Rows:**
  - Each booking row shows Buy, Paid to line and Rebate = (Paid to line − Buy) × containers. This is the engine's R8 rule, and the proof checks that it matches `fin_booking_profit`.
  - Prepaid bookings show Buy and Paid to line, with no rebate.
  - Paid-to-agent lines come from the agent's own vendor bills (one line per bill line, with its narration) and from lines typed on the statement.
  - Extra charges are typed on the statement (`soa_agent_extras`). They are locked once the month is approved.
- **Debit note:** the debit note = rebates + extra charges, per currency. Paid to agent is shown beside it with the net, and is never put on the debit note.
  - "Raise the month's debit note" makes one Draft USD debit note to the agent's party. It uses that day's USD rate only (no rate, no note) and keeps it on the month (`soa_months.debit_note_id`).
  - INR extra charges are shown but not put on the USD note. Question: should they get a separate INR debit note?
- **Admin only:** the functions are security definer and raise for non-Admins. The extras table has Admin-only RLS. Staff see a note in place of the money.
