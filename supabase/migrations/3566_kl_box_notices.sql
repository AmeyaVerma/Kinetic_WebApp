-- A second run stops here and changes nothing; 3566_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3566 and signature = '(done)') then raise exception '3566 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3566 Kinetic NVOCC notices (F49, F75, F149, D14): per box from the real clock, to named people, and cut-offs to staff only.
--  * each morning: last day in 3 days or less, today, or passed. Dhananjay, Chitra and Siddharth; Capt. Khurana only when a box is late (container_notice_people, 3560)
--  * no ring for old bookings on day one: only a last day on or after the setting box_notices_from (the day this file runs) is told, to staff and to customers
--  * the bell keeps the line until the last box is back
--  * customers and agents are told only once the free days were checked
--  * SI, VGM, gate and CY cut-offs 48 and 24 hours before, until the step is done: the documents person and Siddharth. Never a customer or an agent
-- helpers of this file only: keep the body for the undo, then change one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

insert into public.kl_settings (tenant_id, key, value, note, updated_by) select t.id, 'box_notices_from', to_jsonb(public.kl_local_date(now())::text), 'Notices about free days start with last days on or after this date, so old bookings do not all ring at once', 'migration 3566' from public.tenants t where public.kl_tenant(t.id) on conflict (tenant_id, key) do nothing;

create or replace function public._kl_boxes_due(p_tenant uuid, p_within integer) returns table(booking_id uuid, ref text, customer text, direction text, day date, left_days integer, n integer, nos text, checked boolean) language sql stable security definer set search_path to 'public' as $function$
  select x.booking_id, x.ref, x.customer, x.direction, x.last_day, x.last_day - public.kl_local_date(now()), count(*)::int, string_agg(x.no, ', ' order by x.no), bool_and(x.free_checked)
    from jsonb_to_recordset(public._kl_mnr_boxes(p_tenant)) x(booking_id uuid, ref text, customer text, direction text, no text, last_day date, "left" integer, back boolean, free_checked boolean)
   where not x.back and x."left" is not null and x.last_day - public.kl_local_date(now()) <= p_within
     and x.last_day >= coalesce((select (s.value #>> '{}')::date from public.kl_settings s where s.tenant_id = p_tenant and s.key = 'box_notices_from'), '-infinity')
   group by 1, 2, 3, 4, 5
$function$;
-- discharged, still out, and the customer's free days are blank or were only filled in by the form
create or replace function public._kl_free_not_checked(p_tenant uuid) returns table(booking_id uuid, ref text, customer text, n integer, since date, free_days integer) language sql stable security definer set search_path to 'public' as $function$
  select x.booking_id, x.ref, x.customer, count(*)::int, min(x.start), min(x.free_days)
    from jsonb_to_recordset(public._kl_mnr_boxes(p_tenant)) x(booking_id uuid, ref text, customer text, start date, back boolean, free_checked boolean, free_days integer)
   where not x.back and x.start is not null and not x.free_checked and x.start >= coalesce((select (s.value #>> '{}')::date from public.kl_settings s where s.tenant_id = p_tenant and s.key = 'box_notices_from'), '-infinity') - 30 group by 1, 2, 3
$function$;
revoke all on function public._kl_boxes_due(uuid, integer), public._kl_free_not_checked(uuid) from public, anon, authenticated;

create or replace function public.kl_box_warnings() returns integer language plpgsql security definer set search_path to 'public' as $function$
declare t record; r record; u uuid; n int := 0; v_stage text; v_day text;
begin
  for t in select id from public.tenants where public.kl_tenant(id) and public.box_notice_rule(id) loop
    for r in select * from public._kl_boxes_due(t.id, 3) g where g.left_days >= -3 loop
      v_stage := case when r.left_days > 0 then 'soon' when r.left_days = 0 then 'today' else 'late' end;
      insert into public.alert_log (kind, key) values ('kl_box_due', r.booking_id::text || ':' || r.day || ':' || v_stage) on conflict do nothing;
      if not found then continue; end if;
      v_day := case when r.n = 1 then ' container' else ' containers' end;
      for u in select public._container_notice_to(t.id, v_stage = 'late') loop
        perform public.notify_user(t.id, u, case when v_stage = 'late' then 'detention_started' else 'free_days_ending' end,
          r.n || v_day || case v_stage when 'soon' then case when r.direction = 'Export' then ' to gate in within ' else ' to come back within ' end || r.left_days || case when r.left_days = 1 then ' day: ' else ' days: ' end when 'today' then case when r.direction = 'Export' then ' must gate in today: ' else ' must come back today: ' end else ' past the free days: ' end || r.ref,
          coalesce(r.customer, '') || ' · last free day ' || to_char(r.day, 'DD Mon YYYY') || ' · ' || left(r.nos, 200) || case when r.checked then '' else ' · free days not checked yet' end, '/nvocc/' || r.ref || '?tab=container');
        n := n + 1;
      end loop;
    end loop;
    for r in select * from public._kl_free_not_checked(t.id) loop
      insert into public.alert_log (kind, key) values ('kl_free_not_checked', r.booking_id::text) on conflict do nothing;
      if not found then continue; end if;
      for u in select public._container_notice_to(t.id, false) loop
        perform public.notify_user(t.id, u, 'free_days_ending', 'Free days not checked: ' || r.ref, coalesce(r.customer, '') || ' · ' || r.n || case when r.n = 1 then ' container is' else ' containers are' end || ' running since ' || to_char(r.since, 'DD Mon YYYY') || '. ' || case when r.free_days > 0 then 'The form filled in ' || r.free_days || ' days; say if that is right for this customer.' else 'No free days are filled in.' end, '/nvocc/' || r.ref || '?tab=container');
        n := n + 1;
      end loop;
    end loop;
  end loop;
  return n;
end $function$;
revoke all on function public.kl_box_warnings() from public, anon, authenticated;
select cron.schedule('kl-box-warnings', '4 3 * * *', 'select public.kl_box_warnings()');

-- the bell's live list
select pg_temp.swap(3566, 'public.rks_alerts()', $a$    union all
    -- 1430: Kinetic NVOCC lifecycle plans$a$, $b$    union all
    -- 3566: Kinetic's own boxes, until the last one is back
    select 'free_days_ending', case when g.left_days < 0 then 'red' else 'amber' end,
           g.n || case when g.n = 1 then ' container' else ' containers' end || case when g.left_days < 0 then ' past the free days on ' when g.left_days = 0 then ' on the last free day today on ' else ' with ' || g.left_days || ' free day(s) left on ' end || g.ref,
           'Last free day ' || to_char(g.day, 'DD Mon YYYY') || case when g.left_days < 0 then ', ' || -g.left_days || ' day(s) over' else '' end || ': ' || left(g.nos, 140), '/nvocc/' || g.ref || '?tab=container', 'klb-' || g.booking_id || '-' || g.day || '-' || case when g.left_days < 0 then 'o' when g.left_days = 0 then '0' else '2' end
      from public._kl_boxes_due(v_ten, 3) g where public.kl_tenant(v_ten) and public.can_read_nvocc() and public._container_alert_for(v_ten, auth.uid(), v_admin, g.left_days < 0)
    union all
    select 'free_days_ending', 'red', 'Free days not checked on ' || z.ref, z.n || case when z.n = 1 then ' container is' else ' containers are' end || ' running since ' || to_char(z.since, 'DD Mon YYYY') || '. Check the customer''s free days on Container info.', '/nvocc/' || z.ref || '?tab=container', 'klf-' || z.booking_id
      from public._kl_free_not_checked(v_ten) z where public.kl_tenant(v_ten) and public.can_read_nvocc() and public._container_alert_for(v_ten, auth.uid(), v_admin, false)
    union all
    -- 1430: Kinetic NVOCC lifecycle plans$b$);

-- the older notice, one per booking from the planned arrival, is replaced by the above for Kinetic; other companies keep it
select pg_temp.swap(3566, 'public.enqueue_ops_alerts()', $a$where b.direction = 'Import' and not coalesce(b.cancelled, false)$a$, $b$where b.direction = 'Import' and not public.kl_tenant(b.tenant_id) and not coalesce(b.cancelled, false)$b$);
-- customers and agents: only checked free days, and no old bookings on day one
select pg_temp.swap(3566, 'public.portal_free_day_alerts()', $a$and exists (select 1 from public.booking_containers bc where bc.booking_id = x.id) loop$a$, $b$and exists (select 1 from public.booking_containers bc where bc.booking_id = x.id) and public._kl_free_days_checked(x.id) loop$b$);
select pg_temp.swap(3566, 'public.portal_free_day_alerts()', $a$and c.first_charge_date - v_today <= 3 loop$a$, $b$and c.first_charge_date - v_today <= 3
                  and c.first_charge_date > coalesce((select (s.value #>> '{}')::date from public.kl_settings s where s.tenant_id = t.id and s.key = 'box_notices_from'), '-infinity') loop$b$);

-- cut-offs: staff only, 48 and 24 hours before, until the step is done
select pg_temp.swap(3566, 'public.enqueue_cutoff_reminders()', $a$     where c.due_at is not null$a$, $b$     where not public.kl_tenant(b.tenant_id) and c.due_at is not null$b$);
create or replace function public.kl_cutoff_reminders() returns integer language plpgsql security definer set search_path to 'public' as $function$
declare r record; u uuid; n int := 0; v_h int;
begin
  for r in
    select b.id, b.tenant_id, b.booking_ref, b.vessel_name, c.kind, c.at, c.what
      from public.bookings b cross join lateral (values ('SI', b.planned_si_cutoff, 'lc_si', null, 'The SI is not ticked as received.'), ('VGM', b.planned_vgm_cutoff, 'lc_vgm', null, 'The VGM is not ticked as received.'),
          ('CY', b.planned_cy_cutoff, null, 'gate_in', 'Not every container is gated in.'), ('Gate', b.planned_gate_close, null, 'gate_in', 'Not every container is gated in.')) c(kind, at, step, box_step, what)
     where public.kl_tenant(b.tenant_id) and b.module = 'nvocc' and b.direction = 'Export' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false) and b.workflow_status <> 'Hold' and not public._kl_closed(b.id)
       and c.at > now() and c.at <= now() + interval '48 hours'
       and (c.step is null or not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = c.step and m.completed_at is not null)) and (c.box_step is null or not public._kl_box_step_done(b.id, c.box_step))
  loop
    v_h := case when r.at <= now() + interval '24 hours' then 24 else 48 end;
    insert into public.reminder_log (booking_id, kind, due_at) values (r.id, r.kind || ' ' || v_h, r.at) on conflict do nothing; -- a moved cut-off reminds again
    if not found then continue; end if;
    for u in select public._work_person(r.tenant_id, 'documents') union select p.user_id from public.container_notice_people p join public.memberships m on m.user_id = p.user_id and m.tenant_id = p.tenant_id and m.role = 'admin' where p.tenant_id = r.tenant_id and not p.only_late loop
      if u is null then continue; end if;
      perform public.notify_user(r.tenant_id, u, 'cutoff_near', r.kind || ' cut-off within ' || v_h || ' hours: ' || r.booking_ref, to_char(r.at at time zone 'Asia/Kolkata', 'DD Mon, HH24:MI') || coalesce(' · ' || nullif(btrim(r.vessel_name), ''), '') || '. ' || r.what, '/nvocc/' || r.booking_ref || '?tab=lifecycle');
    end loop;
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke all on function public.kl_cutoff_reminders() from public, anon, authenticated;
select cron.schedule('kl-cutoff-reminders', '22 * * * *', 'select public.kl_cutoff_reminders()');

insert into public._functions_before (migration, signature, body) values (3566, '(done)', 'select 1');
