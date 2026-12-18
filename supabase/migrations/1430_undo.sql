-- Undo 1430: takes the Kinetic NVOCC plan reminder out of rks_alerts, puts add_record_comment back, drops kl_booking_comments,
-- _kl_box_step_done and kl_step_plans. Comments already written on NVOCC bookings (table_name 'bookings') are kept in record_comments,
-- so the table_name check is only narrowed back if none exist.
begin;

do $$
declare d text; n text; s int; e int;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  s := position(E'    union all\n    -- 1430: Kinetic NVOCC lifecycle plans' in d);
  if s = 0 then raise notice '1430 undo: rks_alerts has no 1430 branch'; return; end if;
  e := position(E'    union all\n    select ''quote_expiring''' in d);
  if e <= s then raise exception '1430 undo: rks_alerts text not as expected; nothing changed'; end if;
  n := substr(d, 1, s - 1) || substr(d, e);
  execute n;
end $$;

do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.add_record_comment(text,uuid,text,uuid[])'::regprocedure);
  n := regexp_replace(d, E'  elsif p_table = ''bookings'' then [^\\n]*\\n', '');
  if n <> d then execute n; end if;
end $$;

drop function if exists public.kl_booking_comments(uuid);

do $$
begin
  if not exists (select 1 from public.record_comments where table_name = 'bookings') then
    alter table public.record_comments drop constraint if exists record_comments_table_name_check;
    alter table public.record_comments add constraint record_comments_table_name_check check (table_name in ('ff_shipments', 'invoices', 'soa_months'));
  else
    raise notice '1430 undo: NVOCC booking comments exist, the table_name check keeps bookings';
  end if;
end $$;

drop trigger if exists kl_step_plans_audit on public.kl_step_plans;
drop table if exists public.kl_step_plans;
drop function if exists public._kl_box_step_done(uuid, text);

commit;
