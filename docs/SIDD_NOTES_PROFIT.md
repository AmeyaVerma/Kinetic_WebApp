# Profit and loss hidden from staff (16 Dec)

Siddharth, 16 Dec: "anywhere in the erp, no kind of profits or loss should be shown to staff".
Branch `claude/project-thread-br5ndc`, from origin/main. SQL 1240 (1240_proof, 1240_undo). Nothing was applied to the live database.

## Rule
- Only Admins see profit, margin, loss, rebate, GP, or anything that reveals them, in every company (RKS, Kinetic, CFS, classic).
- Staff keep the sell and buy figures their own work needs (quotes, invoices, vendor bills). Only the result is hidden.
- "Preview as user" and "View as role" show what staff would see, so an Admin previewing staff sees no profit either.
- One list of profit boxes: `src/lib/profitKeys.ts` (screens) and `public.profit_key()` (database, SQL 1240). Keep them the same.

## Where staff could see profit before (found 16 Dec, read-only look at the live database)
- Ticks: on RKS, 15 profit boxes were tickable for staff (Finance home, booking profit, sales, agent profit, the profit reports, Reports GP and its export, agent money totals). One Kinetic staff login reached agent money totals (profit per agent).
- Finance report "Unbilled jobs" (a staff box) returned estimated GP per booking.
- Freight list (classic): Estimated and Actual GP tiles, the GP column and the GP column in its CSV.
- Booking page (classic): P&L line and "Actual GP locked"; Vendor bills panel: Estimated and Actual GP.
- Rates tab: Rebate from agent and Profit columns for anyone with the agent rates box; agent rates profit for anyone who could edit.
- Quotations: Margin column, the margin line under the lines, and "loss-making (margin X%)" notices.
- Reports: Gross profit tab and the USD/INR profit panel for anyone with the Reports GP box; Kinetic reports profit for previews.
- Exports: rebate and FX gain or loss columns were not caught by the money-column rule.

## What changed
- `useAccess().can()` refuses a profit box to anyone but an Admin (also while previewing staff). The database does the same in `access_new` and `my_access` (SQL 1240), which is behind every Finance, SOA and Reports profit function.
- Detailed access puts every profit box in the locked "Sensitive" group; SQL 1240 marks them Admin only for every company.
- Screens above gated to Admin. Staff see "This quotation waits for Admin approval before it is sent." instead of the margin.
- Finance Sales, Home dashboard, Booking profit, agent profit and the profit reports are Admin only (they all show GP). Staff keep Receivables, Payables, Purchases, Taxes, Unbilled jobs (without estimated GP), Cash forecast, TDS and Cash collections, as ticked.
- Costing review (booking) is Admin only; it shows profit.
- Export rule now also drops rebate, loss and FX gain/loss columns for staff (`tests/export/margin.test.mjs` updated).

## Left as it is
- `quotations.margin_pct` is still in the row staff can read (they enter the sell and cost lines themselves, so they could work it out anyway). The screens no longer show it. Moving it to an Admin-only table is possible later.
- Agent agreement (rebate terms) stays on its own box: it is the agreed terms, not a profit figure.
- RKS rate and SOA tables were already Admin only at the database (`rks_money_admin_only`).

## For Ameya
Apply `supabase/migrations/1240_hide_profit_from_staff.sql`, then run `1240_proof.sql` (every row true). `1240_undo.sql` puts it all back.
- PUSHED d64ee5b (2026-12-16): all of it, one commit on origin/main f3956ed. Build passes.
