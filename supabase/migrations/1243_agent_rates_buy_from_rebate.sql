-- 1243 (16 Dec 2026): agent rates, every figure as typed. Written by a thread; NOT RUN.
-- Needs 1164 (agent_rate_rebate, tg_agent_rates_line_paid). Safe to run twice. Undo: 1243_undo.sql. Proof: 1243_proof.sql.
--
-- Siddharth's rule (16 Dec): every figure on a booking's agent rates is typed; nothing is filled in by the system.
--   Collect booking, per container type: Sell, Buy, Payable to line (line_paid_rate) and Rebate from agent (rebate_rate), all typed.
--   Buy should equal Payable to line − Rebate from agent: the screens flag a row that does not, but it still saves as typed.
--   Profit = Sell − Buy (the typed Buy). Prepaid booking (0851 rule R8): Sell and Buy only.
--
-- Changes (no saved figure is changed, nothing is backfilled):
--   1. The ff_agent_rates_line_paid trigger (0850, reworked in 1164) is dropped: it worked the rebate out as Payable to line − Buy and
--      filled Payable to line from Buy + Rebate, so a typed rebate never stuck. Rows keep exactly what was saved.
--   2. agent_rate_rebate(buy, paid, rebate): the rebate as typed, never below 0 (was: Payable to line − Buy). Every reader that 1164
--      pointed at it (profit engine est_rebate, agent statements, agent report, agent SOA month) now shows the typed rebate.
--      Prepaid bookings still count no rebate (agent_ship_rebate and the engine check prepaid first, unchanged).

begin;

do $$ begin
  if to_regprocedure('public.agent_rate_rebate(numeric, numeric, numeric)') is null then
    raise exception '1243: run 1164 first (agent_rate_rebate missing)';
  end if;
end $$;

-- ── 1. Nothing is worked out on save any more ────────────────────────────────────────────────────────────────────────────────────
drop trigger if exists ff_agent_rates_line_paid on public.ff_agent_rates;

-- ── 2. The rebate every reader uses: as typed ────────────────────────────────────────────────────────────────────────────────────
create or replace function public.agent_rate_rebate(p_buy numeric, p_paid numeric, p_rebate numeric) returns numeric
language sql immutable set search_path to 'public' as $$
  -- 1243: the typed rebate; p_buy and p_paid are no longer used (kept so the callers patched by 1164 need no change)
  select greatest(coalesce(p_rebate, 0), 0)
$$;
grant execute on function public.agent_rate_rebate(numeric, numeric, numeric) to authenticated;

commit;
