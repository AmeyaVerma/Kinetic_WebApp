-- 0298 Z7 (reduced, as Siddharth answered): free-day warnings only. No exceptions card. Alerts go to the ERP bell, no email (that waits for the R6 mailbox).
--  Each morning (08:30 IST) every RKS import FCL booking that has a discharge date and free days is looked at, using the same free-time clock as the Detention tracker:
--    * 3 days before the free days end (1 to 3 days left)  -> "Free days end in N day(s)"
--    * the last free day (0 days left)                      -> "Last free day is today"
--    * detention has started (1 or 2 days over)             -> "Detention has started"
--  Each warning is sent once per booking and stage (alert_log). A booking whose containers are all returned is never warned. Older overdue bookings (3+ days over) are not warned.
--  Recipients: the people who work free time, i.e. members with the Documentation or Ops role (Chitra, Dhananjay at RKS). They can switch a type off in their notification choices.
--  Cost is never in the message: no amounts, no rates, no expected detention.
begin;

create or replace function public.free_day_warnings() returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare t record; r record; v_user record; n int := 0; v_stage text; v_title text; v_body text; v_type text;
begin
  for t in select id from public.tenants where public.is_rks_tenant(id) loop
    for r in
      select d.ff_id, d.ref, d.customer, min(d.days_left) as lft, min(d.free_ends_on) as ends_on, count(*) filter (where d.returned_on is null) as open_ctrs, count(*) as ctrs
        from public._detention_rows(t.id, false) d
       where d.discharged_on is not null and d.free_days is not null
       group by d.ff_id, d.ref, d.customer
      having count(*) filter (where d.returned_on is null) > 0
    loop
      v_stage := case when r.lft between 1 and 3 then 'f3' when r.lft = 0 then 'f0' when r.lft in (-1, -2) then 'det' else null end;
      if v_stage is null then continue; end if;
      insert into public.alert_log (kind, key) values ('z7_free_days', r.ff_id::text || ':' || v_stage) on conflict do nothing;
      if not found then continue; end if;
      v_type := case when v_stage = 'det' then 'detention_started' else 'free_days_ending' end;
      v_title := case v_stage when 'f3' then 'Free days end in ' || r.lft || ' day' || case when r.lft = 1 then '' else 's' end || ': ' || r.ref
                              when 'f0' then 'Last free day is today: ' || r.ref
                              else 'Detention has started: ' || r.ref end;
      v_body := coalesce(r.customer, '') || ' · ' || r.open_ctrs || ' container' || case when r.open_ctrs = 1 then '' else 's' end || ' not yet returned · free days end ' || to_char(r.ends_on, 'DD Mon YYYY');
      for v_user in select m.user_id from public.memberships m where m.tenant_id = t.id and m.role in ('documentation', 'ops') loop
        perform public.notify_user(t.id, v_user.user_id, v_type, v_title, v_body, '/freight/' || r.ff_id);
        n := n + 1;
      end loop;
    end loop;
  end loop;
  return n;
end $fn$;
revoke all on function public.free_day_warnings() from public, anon, authenticated;

select cron.unschedule('free-day-warnings') where exists (select 1 from cron.job where jobname = 'free-day-warnings');
select cron.schedule('free-day-warnings', '0 3 * * *', 'select public.free_day_warnings()');   -- 08:30 IST

commit;
