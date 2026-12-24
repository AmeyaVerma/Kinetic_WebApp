-- 3381 (RKS audit F75). An RKS export has boxes for the SI and VGM cut-off. The documents person and the admin who gets the container notices are told
-- 48 and 24 hours before each one, once each, until the matching step ("SI received from shipper", "VGM submitted") is ticked. Its own small job, every
-- hour; the shared jobs keep running for Kinetic untouched. No email and no message to a shipper.
create or replace function public.rks_cutoff_reminders() returns integer language plpgsql security definer set search_path to 'public' as $function$
declare r record; u uuid; n int := 0; v_h int;
begin
  for r in
    select f.id, f.tenant_id, f.ref, f.vessel_name, c.kind, c.at
      from public.ff_shipments f cross join lateral (values ('SI', f.planned_si_cutoff, 'exp_si'), ('VGM', f.planned_vgm_cutoff, 'exp_vgm')) c(kind, at, step)
     where public.is_rks_tenant(f.tenant_id) and f.booking_type = 'Export' and f.deleted_at is null and not coalesce(f.is_test, false) and f.closed_at is null and not coalesce(f.lc_closed, false)
       and not coalesce(f.on_hold, false) and coalesce(f.workflow_status, '') <> 'Cancelled' and c.at > now() and c.at <= now() + interval '48 hours'
       and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where t.ff_shipment_id = f.id and t.unticked_at is null and s.code = c.step)
  loop
    v_h := case when r.at <= now() + interval '24 hours' then 24 else 48 end;
    -- the time stands in the key, so a moved cut-off reminds again
    insert into public.ff_told (ff_shipment_id, what) values (r.id, 'cutoff:' || r.kind || ':' || v_h || ':' || to_char(r.at at time zone 'UTC', 'YYYYMMDDHH24MI')) on conflict do nothing;
    if not found then continue; end if;
    for u in select public._work_person(r.tenant_id, 'documents')
             union select p.user_id from public.container_notice_people p join public.memberships m on m.user_id = p.user_id and m.tenant_id = p.tenant_id and m.role = 'admin' where p.tenant_id = r.tenant_id and not p.only_late
    loop
      if u is null then continue; end if;
      perform public.notify_user(r.tenant_id, u, 'cutoff_near', r.kind || ' cut-off within ' || v_h || ' hours: ' || r.ref,
        to_char(r.at at time zone 'Asia/Kolkata', 'DD Mon, HH24:MI') || coalesce(' · ' || nullif(btrim(r.vessel_name), ''), '') || '. ' || case r.kind when 'SI' then 'The SI is not ticked as received.' else 'The VGM is not ticked as submitted.' end, '/freight/' || r.id || '?tab=lifecycle');
    end loop;
    n := n + 1;
  end loop;
  return n;
end $function$;
revoke all on function public.rks_cutoff_reminders() from public, anon, authenticated;
select cron.schedule('rks-cutoff-reminders', '20 * * * *', 'select public.rks_cutoff_reminders()');
