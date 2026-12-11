-- 0626 (T3, Siddharth 11 Dec): a lifecycle step with a future planned date reminds every day until that date.
-- 0522 already reminds from the planned date onward ("Did the <step> get completed?", kind step_confirm) until Done.
-- This adds the days before it: while a step is not Done and its planned date is after today, the bell shows
-- "Coming up: <step> on <date>" once a day (same kind step_confirm, so the existing "Lifecycle step to confirm" setting
-- covers it; a new key every day so it comes back as unread). Step dates (ff_step_dates, source Planned) and container
-- steps (the earliest container date, only while every container date for that step is still in the future) both count.
-- Rewrites the live rks_alerts() text the same way 0522 did; stops if the text is not as expected; runs once only.
begin;
do $$
declare d text; n text; br text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if d like '%Coming up: %' then return; end if;
  br := $b$    union all
    select 'step_confirm'::text, 'amber'::text, ('Coming up: ' || p.step_name || ' on ' || to_char(p.d, 'DD Mon YYYY'))::text,
           (p.ref || ' · ' || (p.d - current_date) || case when p.d - current_date = 1 then ' day' else ' days' end || ' to go · tick Done once it happens')::text,
           ('/freight/' || p.ff_id)::text, ('su-' || p.ff_id || '-' || p.code || '-' || current_date)::text
      from (
        select f.id ff_id, f.ref, sd.step_code code, sd.step_date d, x.name step_name
          from public.ff_step_dates sd join public.ff_shipments f on f.id = sd.ff_shipment_id
          cross join lateral (select s.id, s.name from public.ff_steps_for(f.id) s where s.code = sd.step_code and s.active and s.container_field is null limit 1) x
         where v_ops and sd.tenant_id = v_ten and sd.source = 'Planned' and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false
           and coalesce(f.on_hold, false) = false and sd.step_date > current_date
           and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = f.id and t.step_id = x.id and t.unticked_at is null)
        union all
        select f.id, f.ref, x.code, min((to_jsonb(c) ->> x.container_field)::date), x.name
          from public.ff_containers c join public.ff_shipments f on f.id = c.ff_shipment_id
          cross join lateral (select s.id, s.code, s.name, s.container_field from public.ff_steps_for(f.id) s where s.container_field is not null and s.active and (to_jsonb(c) ->> s.container_field) is not null) x
         where v_ops and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.lc_closed, false) = false and coalesce(f.on_hold, false) = false
           and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = f.id and t.step_id = x.id and t.unticked_at is null)
         group by f.id, f.ref, x.code, x.name
        having min((to_jsonb(c) ->> x.container_field)::date) > current_date
      ) p
$b$;
  n := replace(d, E'    union all\n    select ''quote_expiring''', br || E'    union all\n    select ''quote_expiring''');
  if n = d then raise exception 'rks_alerts text not as expected'; end if;
  execute n;
end $$;
commit;
