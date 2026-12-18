-- 0850 (M9 profit engine, part 1 of 3): the two table rules the engine stands on. RKS only. Written by the Finance thread; NOT RUN.
-- Apply order: 0850, 0851, 0852, 0853. Proof: 0850_proof.sql (BEGIN ... ROLLBACK).
--
-- 1. A USD (or any foreign-currency) invoice line cannot be saved without its exchange rate (Siddharth's P&L review, rule 4).
--    invoice_lines.ex_rate is "INR for 1 unit of the line currency" on RKS (0211). A foreign line saved with no rate, 0 or 1
--    (the old default) is refused by the database with a clear message, whatever screen or import sends it.
--    Only when the line's currency or rate is written (insert, or an update of currency / ex_rate), so issued lines that are never
--    touched stay as they are. Kinetic and Fedrex lines are not checked (their lines state the rate on the invoice, not the line).
--
-- 2. "Paid to line" per container type on the agent rates (rule 8: rebate = (paid to line - buy) x containers).
--    ff_agent_rates gets line_paid_rate (what was paid to the shipping line for one container of that type, in the row's currency).
--    Existing rows are filled with buy + rebate, so every rebate already on file stays exactly the same under the new rule.
--    A trigger keeps the two in step while the booking's Rates tab still types the rebate:
--      * a save that changes line_paid_rate (the new SOA / Finance screens)  -> rebate_rate = greatest(paid - buy, 0)
--      * a save that changes buy or rebate only (the booking's Rates tab)      -> line_paid_rate = buy + rebate
--      * anything else (container count, check-split flag)                     -> both left as they are
--    The engine (0851) always works the rebate out as (line_paid_rate - buy_rate) x containers; rebate_rate is kept only for the
--    screens that still read it. The table stays Admin only (rates_agent), unchanged.

-- 1. ---------------------------------------------------------------------------------------------------------------------------
create or replace function public.tg_invoice_line_needs_rate() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid;
begin
  if coalesce(new.currency, 'INR') = 'INR' then return new; end if;
  if new.ex_rate is not null and new.ex_rate > 1 then return new; end if;
  select coalesce(new.tenant_id, i.tenant_id) into v_ten from public.invoices i where i.id = new.invoice_id;
  if v_ten is null or not public.is_rks_tenant(v_ten) then return new; end if;
  raise exception 'Line %: a % line needs its exchange rate (INR for 1 %). Type the rate and save again.',
    coalesce(new.line_no::text, '?'), new.currency, new.currency
    using errcode = 'check_violation', hint = 'Use the day''s rate from Master Data > Exchange rates.';
end $$;
revoke all on function public.tg_invoice_line_needs_rate() from public, anon, authenticated;

drop trigger if exists invoice_line_needs_rate on public.invoice_lines;
create trigger invoice_line_needs_rate before insert or update of currency, ex_rate on public.invoice_lines
  for each row execute function public.tg_invoice_line_needs_rate();

-- 2. ---------------------------------------------------------------------------------------------------------------------------
alter table public.ff_agent_rates add column if not exists line_paid_rate numeric;
update public.ff_agent_rates set line_paid_rate = buy_rate + rebate_rate where line_paid_rate is null;
alter table public.ff_agent_rates drop constraint if exists ff_agent_rates_line_paid_rate_check;
alter table public.ff_agent_rates add constraint ff_agent_rates_line_paid_rate_check check (line_paid_rate is null or line_paid_rate >= 0);
comment on column public.ff_agent_rates.line_paid_rate is 'Paid to the shipping line for one container of this type (row currency). Rebate = (line_paid_rate - buy_rate) x containers (0850).';

create or replace function public.tg_agent_rates_line_paid() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    if new.line_paid_rate is not null then new.rebate_rate := greatest(new.line_paid_rate - new.buy_rate, 0);
    else new.line_paid_rate := new.buy_rate + new.rebate_rate; end if;
  elsif new.line_paid_rate is distinct from old.line_paid_rate and new.line_paid_rate is not null then
    new.rebate_rate := greatest(new.line_paid_rate - new.buy_rate, 0);
  elsif new.buy_rate is distinct from old.buy_rate or new.rebate_rate is distinct from old.rebate_rate then
    new.line_paid_rate := new.buy_rate + new.rebate_rate;
  end if;
  return new;
end $$;
revoke all on function public.tg_agent_rates_line_paid() from public, anon, authenticated;

drop trigger if exists ff_agent_rates_line_paid on public.ff_agent_rates;
create trigger ff_agent_rates_line_paid before insert or update on public.ff_agent_rates
  for each row execute function public.tg_agent_rates_line_paid();
