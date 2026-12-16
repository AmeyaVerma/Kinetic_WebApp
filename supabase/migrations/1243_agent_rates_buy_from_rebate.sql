-- 1243 (16 Dec 2026): agent rates, Buy worked out from Payable to line and the rebate. Written by a thread; NOT RUN.
-- Needs 1164 (agent_rate_rebate, booking_prepaid, tg_agent_rates_line_paid). Safe to run twice. Undo: 1243_undo.sql. Proof: 1243_proof.sql.
--
-- Siddharth's rule (16 Dec, replaces 15 Dec):
--   "Buy should be equal to paid to line - Rebate from agent, buy and sell shouldnt be in calculation"
--   "then the final profit should be Sell - Buy"
--   Collect booking, per container type: Sell, Payable to line (line_paid_rate) and Rebate from agent (rebate_rate) are typed;
--     Buy (buy_rate) = Payable to line − Rebate from agent, worked out, never below 0. Profit = Sell − Buy.
--   Prepaid booking (0851 rule R8): Sell and Buy only, both typed. Nothing is worked out.
--
-- buy_rate keeps holding Buy (now the worked-out figure), so every reader (profit engine 0851, agent statements 0269/0271,
-- agent SOA month 1164, purchase compare) keeps working unchanged. Before 1243: the rebate was worked out from a typed Buy.
--
-- Changes:
--   1. tg_agent_rates_line_paid: on a collect booking, Buy := Payable to line − Rebate (rebate as typed). Prepaid rows are left alone.
--      A row saved with no Payable to line yet (save_agent_rates writes it just after the row) takes Buy + Rebate for it.
--   2. agent_rate_rebate(buy, paid, rebate): the rebate as typed, never below 0 and never above Payable to line (was: paid − buy).
--   3. Existing collect rows are brought in line once: a blank Payable to line becomes Buy + Rebate (the old meaning), a rebate above
--      Payable to line is cut to it, and Buy becomes Payable to line − Rebate. Rows where the old rule had cut the rebate to 0 because
--      Buy was above Payable to line get Buy = Payable to line (their profit changes); 1243_proof.sql lists every row that changes first.
--      Old values are kept in ff_agent_rates_bak_1243 (Admin-only data: no access for app users).
--   Approved agent statements whose bookings change show "Changed since SOA" until they are reopened and approved again.

begin;

do $$ begin
  if to_regprocedure('public.agent_rate_rebate(numeric, numeric, numeric)') is null or to_regprocedure('public.booking_prepaid(uuid)') is null then
    raise exception '1243: run 1164 first (agent_rate_rebate / booking_prepaid missing)';
  end if;
end $$;

-- ── Backup of the figures this file may change (kept from the first run) ─────────────────────────────────────────────────────────
create table if not exists public.ff_agent_rates_bak_1243 as
  select id, ff_shipment_id, container_type, buy_rate, rebate_rate, line_paid_rate, now() as saved_at from public.ff_agent_rates;
alter table public.ff_agent_rates_bak_1243 enable row level security;
revoke all on public.ff_agent_rates_bak_1243 from public, anon, authenticated;

-- ── 1. The trigger: Buy = Payable to line − Rebate on a collect booking ──────────────────────────────────────────────────────────
create or replace function public.tg_agent_rates_line_paid() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  -- 1243: prepaid = Sell and Buy only, Buy typed; nothing is worked out
  if public.booking_prepaid(new.ff_shipment_id) then return new; end if;
  if tg_op = 'INSERT' then
    if new.line_paid_rate is null and coalesce(new.buy_rate, 0) + coalesce(new.rebate_rate, 0) > 0 then
      new.line_paid_rate := coalesce(new.buy_rate, 0) + coalesce(new.rebate_rate, 0);   -- save_agent_rates sets the typed figure right after
    end if;
  elsif new.line_paid_rate is not distinct from old.line_paid_rate
    and new.rebate_rate is not distinct from old.rebate_rate
    and new.buy_rate is not distinct from old.buy_rate then
    return new;                                                                          -- quantity or flags only: nothing to work out
  elsif new.line_paid_rate is null and old.line_paid_rate is null then
    new.line_paid_rate := case when coalesce(new.buy_rate, 0) + coalesce(new.rebate_rate, 0) > 0
                               then coalesce(new.buy_rate, 0) + coalesce(new.rebate_rate, 0) end;   -- an older row or screen: Buy + Rebate
  end if;
  new.buy_rate := greatest(coalesce(new.line_paid_rate, 0) - greatest(coalesce(new.rebate_rate, 0), 0), 0);
  return new;
end $$;
revoke all on function public.tg_agent_rates_line_paid() from public, anon, authenticated;
drop trigger if exists ff_agent_rates_line_paid on public.ff_agent_rates;
create trigger ff_agent_rates_line_paid before insert or update on public.ff_agent_rates
  for each row execute function public.tg_agent_rates_line_paid();

-- ── 2. The rebate every reader uses: as typed, 0..Payable to line ────────────────────────────────────────────────────────────────
create or replace function public.agent_rate_rebate(p_buy numeric, p_paid numeric, p_rebate numeric) returns numeric
language sql immutable set search_path to 'public' as $$
  -- 1243: p_buy is no longer used (Buy is worked out from the rebate); kept so the callers patched by 1164 need no change
  select case when p_paid is not null then least(greatest(coalesce(p_rebate, 0), 0), greatest(p_paid, 0))
              else greatest(coalesce(p_rebate, 0), 0) end
$$;
grant execute on function public.agent_rate_rebate(numeric, numeric, numeric) to authenticated;

-- ── 3. Bring existing collect rows in line (once; a second run finds nothing to change) ──────────────────────────────────────────
with x as (
  select r.id,
         coalesce(r.line_paid_rate, case when r.buy_rate + r.rebate_rate > 0 then r.buy_rate + r.rebate_rate end) as paid,
         r.rebate_rate
    from public.ff_agent_rates r
   where not public.booking_prepaid(r.ff_shipment_id)),
y as (
  select x.id, x.paid, least(greatest(x.rebate_rate, 0), coalesce(x.paid, 0)) as rebate from x)
update public.ff_agent_rates r
   set line_paid_rate = y.paid, rebate_rate = y.rebate, buy_rate = greatest(coalesce(y.paid, 0) - y.rebate, 0)
  from y
 where r.id = y.id
   and (r.line_paid_rate is distinct from y.paid or r.rebate_rate is distinct from y.rebate
        or r.buy_rate is distinct from greatest(coalesce(y.paid, 0) - y.rebate, 0));

commit;
