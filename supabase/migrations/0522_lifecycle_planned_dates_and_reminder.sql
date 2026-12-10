-- 0522: Lifecycle: a date and a tick are two separate things (RKS and Kinetic freight bookings).
-- 1) A step's own date (the Date button, save_ff_step) is now marked as a PLANNED date (source 'Planned'). It never ticks the step and never moves the %.
-- 2) Container dates (stuffed, sailed, gate-in ...) used to tick the step by themselves once every container had one. A date in the future is only a plan,
--    so the step is now auto-ticked only when every container's date is today or earlier; a future date removes that automatic tick again
--    (a tick made by a person is never touched). Done on the screen ticks the step.
-- 3) Reminder: from the planned date onward, while the step is not Done, the bell shows "Did the <step> get completed?" each day (rks_alerts, kind step_confirm,
--    a new key every day so it comes back as unread), for planned dates in the last 30 days.
begin;

-- 1) save_ff_step marks the date as planned
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.save_ff_step(uuid,text,date,text,integer,jsonb)'::regprocedure);
  n := replace(d, 'utr, updated_by_name)', 'utr, updated_by_name, source)');
  n := replace(n, 'nullif(p_extra->>''utr'', ''''), coalesce(v_me, ''Staff''))', 'nullif(p_extra->>''utr'', ''''), coalesce(v_me, ''Staff''), ''Planned'')');
  n := replace(n, 'set step_date = excluded.step_date, note = excluded.note,', 'set step_date = excluded.step_date, source = ''Planned'', note = excluded.note,');
  if n = d or n not like '%''Planned'')%' or n not like '%source = ''Planned''%' then raise exception 'save_ff_step text not as expected'; end if;
  execute n;
end $$;

-- 2) container dates tick the step only when every date is today or earlier
create or replace function public.ff_container_steps_sync(p_ff uuid, p_field text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare st public.lifecycle_steps%rowtype; n int; k int; v_min date; v_max date; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into st from public.ff_steps_raw(p_ff) where container_field = p_field;
  if not found then return; end if;
  execute format('select count(*), count(%I), min(%I), max(%I) from public.ff_containers where ff_shipment_id = $1', p_field, p_field, p_field) into n, k, v_min, v_max using p_ff;
  if n > 0 and k = n and v_max <= v_today then perform public.ff_auto_tick(p_ff, st.code, v_min, 'Container dates');
  elsif n > 0 and k = n then perform public.ff_auto_untick(p_ff, st.code, 'Container dates', 'A container date is in the future (planned, not done)');
  elsif n > 0 then perform public.ff_auto_untick(p_ff, st.code, 'Container dates', 'A container date was removed');
  end if;
end $function$;

-- 3) the daily reminder on the bell
do $$
declare d text; n text; br text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  br := $b$    union all
    select 'step_confirm'::text, 'amber'::text, 'Did the ' || lower(p.step_name) || ' get completed?'::text,
           (p.ref || ' · planned ' || to_char(p.d, 'DD Mon YYYY'))::text, ('/freight/' || p.ff_id)::text, ('sc-' || p.ff_id || '-' || p.code || '-' || current_date)::text
      from (
        select f.id ff_id, f.ref, sd.step_code code, sd.step_date d, x.name step_name
          from public.ff_step_dates sd join public.ff_shipments f on f.id = sd.ff_shipment_id
          cross join lateral (select s.id, s.name from public.ff_steps_for(f.id) s where s.code = sd.step_code and s.active and s.container_field is null limit 1) x
         where v_ops and sd.tenant_id = v_ten and sd.source = 'Planned' and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false
           and coalesce(f.on_hold, false) = false and sd.step_date <= current_date and sd.step_date >= current_date - 30
           and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = f.id and t.step_id = x.id and t.unticked_at is null)
        union all
        select f.id, f.ref, x.code, min((to_jsonb(c) ->> x.container_field)::date), x.name
          from public.ff_containers c join public.ff_shipments f on f.id = c.ff_shipment_id
          cross join lateral (select s.id, s.code, s.name, s.container_field from public.ff_steps_for(f.id) s where s.container_field is not null and s.active and (to_jsonb(c) ->> s.container_field) is not null) x
         where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false and coalesce(f.on_hold, false) = false
           and (to_jsonb(c) ->> x.container_field)::date <= current_date and (to_jsonb(c) ->> x.container_field)::date >= current_date - 30
           and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = f.id and t.step_id = x.id and t.unticked_at is null)
         group by f.id, f.ref, x.code, x.name
      ) p
$b$;
  n := replace(d, E'    union all\n    select ''quote_expiring''', br || E'    union all\n    select ''quote_expiring''');
  if n = d then raise exception 'rks_alerts text not as expected'; end if;
  execute n;
end $$;
commit;
