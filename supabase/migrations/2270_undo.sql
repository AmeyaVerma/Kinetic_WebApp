-- 2270 undo: puts the six functions back as they were before 2270, drops _stmt_incentive_usd and the incentive_rate column.
-- Dropping the column loses every incentive typed since 2270 (sell, buy, payable to line and rebate stay as typed).
begin;
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '2270 undo: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;

select pg_temp.patch_fn('public._fin_lines(uuid[])'::regprocedure,
  $n$
        ('est_incentive', q.n * coalesce(r.incentive_rate, 0)) /*2270*/,$n$, '', 1);

select pg_temp.patch_fn('public._fin_core_fin_booking_profit(text, date, date, uuid)'::regprocedure,
  $n$
      public.fin_m(sum(l.inr) filter (where l.kind = 'est_incentive'), sum(l.usd) filter (where l.kind = 'est_incentive'), sum(l.amount) filter (where l.kind = 'est_incentive' and l.currency = 'USD'), count(*) filter (where l.kind = 'est_incentive' and (l.inr is null or l.usd is null))) as ei /*2270*/,$n$, '', 1);
select pg_temp.patch_fn('public._fin_core_fin_booking_profit(text, date, date, uuid)'::regprocedure,
  $n$public.fin_m_add(coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.ei, public.fin_m(0, 0, 0, 0))) /*2270 cost*/$n$, $o$coalesce(a.eb, public.fin_m(0, 0, 0, 0))$o$, 1);
select pg_temp.patch_fn('public._fin_core_fin_booking_profit(text, date, date, uuid)'::regprocedure,
  $n$public.fin_m_add(coalesce(a.eb, public.fin_m(0, 0, 0, 0)), coalesce(a.ei, public.fin_m(0, 0, 0, 0)))) /*2270 gp*/$n$, $o$coalesce(a.eb, public.fin_m(0, 0, 0, 0)))$o$, 1);

select pg_temp.patch_fn('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure, $n$, 'est_incentive' /*2270*/)$n$, ')', 1);
select pg_temp.patch_fn('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure, $n$ when 'est_incentive' then -l.inr end$n$, ' end', 1);
select pg_temp.patch_fn('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure, $n$ when 'est_incentive' then -l.usd end$n$, ' end', 1);
select pg_temp.patch_fn('public._fin_core_fin_unbilled_jobs(text, date, date, date)'::regprocedure, $n$ when 'est_incentive' then -l.amount end$n$, ' end', 1);

select pg_temp.patch_fn('public.agent_report_money(uuid, date, date)'::regprocedure, $n$ - public._stmt_incentive_usd(s.id) /*2270*/$n$, '', 1);
drop function if exists public._stmt_incentive_usd(uuid);

select pg_temp.patch_fn('public.save_agent_rates(uuid, jsonb, text)'::regprocedure,
  $n$  -- 2270: incentive per unit as typed (blank = 0); rows without the key keep theirs
  update public.ff_agent_rates a
     set incentive_rate = x.inc, updated_at = now()
    from (select nullif(trim(e->>'container_type'), '') as t, greatest(coalesce(nullif(e->>'incentive_rate', '')::numeric, 0), 0) as inc
            from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e where e ? 'incentive_rate') x
   where a.ff_shipment_id = p_ship and a.container_type = x.t and a.incentive_rate is distinct from x.inc;
$n$, '', 1);

select pg_temp.patch_fn('public.audit_agent_rates()'::regprocedure,
  $n$    if new.incentive_rate is distinct from old.incentive_rate then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, 'Incentive per unit', old.incentive_rate::text, new.incentive_rate::text); end if; /*2270*/
$n$, '', 1);

alter table public.ff_agent_rates drop constraint if exists ff_agent_rates_incentive_chk;
alter table public.ff_agent_rates drop column if exists incentive_rate;
commit;
