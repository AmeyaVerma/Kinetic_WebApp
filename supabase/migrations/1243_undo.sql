-- Undo 1243: puts back the 1164 rule (Rebate from agent = Payable to line − Buy, worked out on save). No saved figure is touched;
-- rows saved after 1243 keep their typed rebate until they are saved again.
begin;

create or replace function public.agent_rate_rebate(p_buy numeric, p_paid numeric, p_rebate numeric) returns numeric
language sql immutable set search_path to 'public' as $$
  select case
    when p_paid is not null then greatest(p_paid - coalesce(p_buy, 0), 0)
    else greatest(coalesce(p_rebate, 0), 0) end
$$;
grant execute on function public.agent_rate_rebate(numeric, numeric, numeric) to authenticated;

create or replace function public.tg_agent_rates_line_paid() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    if new.line_paid_rate is not null then new.rebate_rate := greatest(new.line_paid_rate - new.buy_rate, 0);
    elsif new.rebate_rate > 0 then new.line_paid_rate := new.buy_rate + new.rebate_rate;
    end if;
  elsif new.line_paid_rate is distinct from old.line_paid_rate then
    new.rebate_rate := case when new.line_paid_rate is null then 0 else greatest(new.line_paid_rate - new.buy_rate, 0) end;
  elsif new.rebate_rate is distinct from old.rebate_rate then
    new.line_paid_rate := case when new.rebate_rate > 0 or old.line_paid_rate is not null then new.buy_rate + new.rebate_rate end;
  elsif new.buy_rate is distinct from old.buy_rate and new.line_paid_rate is not null then
    new.rebate_rate := greatest(new.line_paid_rate - new.buy_rate, 0);
  end if;
  return new;
end $$;
revoke all on function public.tg_agent_rates_line_paid() from public, anon, authenticated;
drop trigger if exists ff_agent_rates_line_paid on public.ff_agent_rates;
create trigger ff_agent_rates_line_paid before insert or update on public.ff_agent_rates
  for each row execute function public.tg_agent_rates_line_paid();

commit;
