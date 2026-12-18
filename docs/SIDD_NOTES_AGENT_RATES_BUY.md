# Agent rates: every figure typed, Buy checked against Payable to line − Rebate (16 Dec 2026)

Siddharth's words (16 Dec): "Buy should match Paid to line - Rebate from agent", "buy should be equal to paid to line - Rebate from agent", "then the final profit should be Sell - Buy", and then "everything can be types why the fuck would it be filled in". So nothing is filled in by the system; the formula is a check.

## The rule now
- **Collect booking**, per container type: **Sell, Buy, Payable to line and Rebate from agent are all typed.**
- **Check, never a block:** when Buy ≠ Payable to line − Rebate from agent, the Buy box turns amber with "Should be X" under it, and an amber line above the totals names each row. The rates still save as typed. No check while Payable to line is blank.
- **Profit = Sell − Buy** (the typed Buy; Admin only, as before). The rebate is never added on top.
- **Prepaid booking**: Sell and Buy only, unchanged.
- Nothing is required; blanks count as 0.

## Screens changed
- `src/lib/agentRates.ts`: `agentRebate(rebate, prepaid)` = typed rebate (0 on prepaid); `buyMismatch(buy, paid, rebate, prepaid)` gives the expected Buy or null; `savedAgentRate(row, prepaid)` for readers (all figures as saved).
- `src/components/ff/AgentRatesSection.tsx` (booking Rates tab): Rebate from agent is now a typed box next to Payable to line; mismatch flag on Buy.
- `src/components/rks-booking/NewBooking.tsx` (Rates step): Sell, Buy, Payable to line, Rebate from agent, all typed, same flag.
- Readers use the saved figures through `savedAgentRate`: `OverviewCards.tsx` (Money card), `finance/RatesTab.tsx`, `pages/soa/SoaBookingsTab.tsx`. Wording only: `finance/section/screens.tsx`, `financeApi.ts`, `soaData.ts`.

## SQL for Ameya (NOT RUN): next free number after this is 1244
- `supabase/migrations/1243_agent_rates_buy_from_rebate.sql` (needs 1164): drops the `ff_agent_rates_line_paid` trigger, which worked the rebate out as Payable to line − Buy on every save; `agent_rate_rebate` returns the typed rebate, so the profit engine, agent statements, agent report and agent SOA month show what was typed. **No saved figure is changed and nothing is backfilled.**
- **Until 1243 runs, a typed rebate does not stick**: the old trigger replaces it with Payable to line − Buy on save.
- `1243_proof.sql`: checks the rule and that a typed mismatch saves as typed (rolled back), and lists saved collect rows whose Buy ≠ Payable to line − Rebate (these will show the amber flag).
- `1243_undo.sql`: puts back the 1164 trigger and rule.

PUSHED: claude/project-thread-v41kqi (second commit replaces the first's worked-out Buy)
