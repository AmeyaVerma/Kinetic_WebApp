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

## Wiring the profit engine (DEV 27, migrations 0850–0869)

1. Fill each function in `engine` in `financeApi.ts` with a call to the engine (one per screen). The row types in that file are
   the contract: every engine amount is a `Money` (one INR total, the USD figure for the switch, the USD part, and how many lines
   had no rate).
2. Set `PROFIT_ENGINE_READY = true`.
3. Nothing in the screens needs to change. The rules the screens already state: only issued Tax Invoices, Debit and Credit Notes
   count; proformas shown apart as "billed on proforma"; cost only from bills matched in Zoho; one profit month per booking;
   that day's rate or "no rate"; rebate = (paid to line − buy) × containers; customer profit follows the invoice party.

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
