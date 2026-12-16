# Agent rates: Buy = Payable to line − Rebate from agent (16 Dec 2026)

Siddharth's words (16 Dec): "Buy should match Paid to line - Rebate from agent, buy and sell shouldnt be in calculation. buy should be equal to paid to line - Rebate from agent", "then the final profit should be Sell - Buy". Replaces the 15 Dec rule (Buy typed, Rebate = Payable to line − Buy).

## The rule now
- **Collect booking**, per container type: Sell, Payable to line and Rebate from agent are typed. **Buy = Payable to line − Rebate from agent**, worked out and read-only (0 when below 0; a rebate above Payable to line only counts up to it). **Profit = Sell − Buy** (Admin only, as before).
- **Prepaid booking**: Sell and Buy only, both typed. Unchanged.
- Nothing is required; blanks count as 0.
- `ff_agent_rates.buy_rate` still holds Buy (now the worked-out figure), so the profit engine, agent statements, agent SOA month and purchase compare keep working with no change.

## Screens changed
- `src/lib/agentRates.ts`: new `agentBuy`, `agentRebate(paid, rebate, prepaid)` (argument order changed), `savedAgentRate(row, prepaid)` for readers; `savedPayableToLine` now falls back to Buy + Rebate for older rows with no Payable to line.
- `src/components/ff/AgentRatesSection.tsx` (booking Rates tab, Agent rates panel): collect columns are Sell, Payable to line, Rebate from agent (typed) then Buy (worked out); totals in the same order. Prefill from the agent's agreement fills Payable to line on collect (Buy on prepaid). Hint when a rebate is above Payable to line.
- `src/components/rks-booking/NewBooking.tsx` (Rates step): Sell, Payable to line, Rebate typed; Buy shown worked out. An older draft that had Buy turns into Payable to line / rebate.
- Readers moved to `savedAgentRate`: `OverviewCards.tsx` (Money card), `finance/RatesTab.tsx`, `pages/soa/SoaBookingsTab.tsx`, `invoicing/PurchaseInvoicesPanel.tsx` (buy compare now knows prepaid).
- Wording only: `finance/section/screens.tsx`, `financeApi.ts`, `soaData.ts`, SOA tab notes.

## SQL for Ameya (NOT RUN): next free number after this is 1244
- `supabase/migrations/1243_agent_rates_buy_from_rebate.sql` (needs 1164): trigger keeps Buy = Payable to line − Rebate on collect rows; `agent_rate_rebate` returns the typed rebate (capped at Payable to line); one-time backfill of existing collect rows (blank Payable to line → Buy + Rebate; Buy → Payable to line − Rebate). Old figures saved in `ff_agent_rates_bak_1243`.
- `1243_proof.sql`: first lists every row the backfill changes (rows marked "BUY CHANGES" are where the old rule had Buy above Payable to line; their Buy drops to Payable to line and profit changes), then checks the trigger on a real row. All rolled back.
- `1243_undo.sql`: puts back the 1164 rule and the old figures.
- Until 1243 runs, the screens still save the right figures (the 1164 trigger works out the same rebate from the saved Buy), and screens show Buy = Payable to line − Rebate even for older rows.
- Approved agent statements whose bookings change show "Changed since SOA" until reopened and approved again.

PUSHED: claude/project-thread-v41kqi
