-- 1975 undo: puts every function back as it was before 1975, then drops agent_side_rebate and the two columns.
-- Dropping the columns loses any rebate direction and party typed since 1975 (the rebate amounts stay as typed).
begin;
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '1975: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;

-- save_agent_rates: take out the 1975 checks and the direction/party update
create or replace function pg_temp.cut(p_fn regprocedure, p_from text, p_to text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); a int := position(p_from in d); b int;
begin
  if a = 0 then raise exception '1975 undo: % has no 1975 block', p_fn; end if;
  b := position(p_to in substr(d, a));
  if b = 0 then raise exception '1975 undo: % block end not found', p_fn; end if;
  execute substr(d, 1, a - 1) || substr(d, a + b - 1);
end $$;
select pg_temp.cut('public.save_agent_rates(uuid,jsonb,text)', '  -- 1975: rebate direction and party are checked first', '  select max(updated_at)::text into v_cur');
select pg_temp.cut('public.save_agent_rates(uuid,jsonb,text)', '  -- 1975: rebate direction and party as sent', 'end $function$');
select pg_temp.cut('public.audit_agent_rates()', '    if new.rebate_direction is distinct from old.rebate_direction', '    if new.currency is distinct from old.currency then');

select pg_temp.patch_fn('public._fin_core_fin_rebates(text,date,date)',
  $n$l.kind in ('est_rebate', 'est_rebate_to')$n$, $o$l.kind = 'est_rebate'$o$, 4);
select pg_temp.patch_fn('public._fin_core_fin_rebates(text,date,date)',
  $n$y.kind in ('est_paid', 'est_buy', 'est_rebate', 'est_rebate_to')$n$, $o$y.kind in ('est_paid', 'est_buy', 'est_rebate')$o$, 1);
select pg_temp.patch_fn('public._fin_lines(uuid[])',
  E'     where q.n > 0 and (k.kind <> ''est_rebate_to'' or r.rebate_direction = ''to'')),', E'     where q.n > 0),', 1);
select pg_temp.patch_fn('public._fin_lines(uuid[])',
  $n$('est_rebate', case when b.prepaid or r.rebate_direction = 'to' then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end),
        ('est_rebate_to', case when b.prepaid then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end)) k(kind, amount)$n$,
  $o$('est_rebate', case when b.prepaid then 0 else q.n * public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate) end)) k(kind, amount)$o$, 1);
select pg_temp.patch_fn('public.statement_booking_view(uuid)',
  'public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, public.agent_side_rebate(p_ship, r.rebate_rate, r.rebate_direction, r.rebate_party_id))',
  'public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, r.rebate_rate)', 1);
select pg_temp.patch_fn('public._stmt_fig(uuid)',
  'public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, public.agent_side_rebate(p_ship, r.rebate_rate, r.rebate_direction, r.rebate_party_id))',
  'public.agent_ship_rebate(p_ship, r.buy_rate, r.line_paid_rate, r.rebate_rate)', 2);
select pg_temp.patch_fn('public.agent_soa_month(uuid,date)',
  'public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, public.agent_side_rebate(r.ff_shipment_id, r.rebate_rate, r.rebate_direction, r.rebate_party_id))',
  'public.agent_rate_rebate(r.buy_rate, r.line_paid_rate, r.rebate_rate)', 1);

drop function if exists public.agent_side_rebate(uuid, numeric, text, uuid);
alter table public.ff_agent_rates drop constraint if exists ff_agent_rates_rebate_direction_chk;
drop index if exists public.ff_agent_rates_rebate_party_idx;
alter table public.ff_agent_rates drop column if exists rebate_party_id, drop column if exists rebate_direction;
commit;
