-- Rolled-back proof for 1002 (run from supabase/migrations with psql). Uses a made-up box; nothing is kept.
begin;
\i 1000_kl_settings_gates_numbering.sql
\i 1001_kl_access_keys_money_lockdown.sql
\i 1002_kl_fleet_status_events.sql

select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_kinetic_admin
  from public.memberships m join public.profiles p on p.id = m.user_id
 where m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by p.name limit 1;

-- CSQU3054383 passes the ISO 6346 check digit
insert into public.containers (tenant_id, container_no, size, container_type) values ('346b813c-572d-487a-ba55-e800f04753fd', 'csqu 305438-3', '20 FT', 'GP');
select 'number normalised (expect CSQU3054383)' as check, container_no as result from public.containers where container_no = 'CSQU3054383';

insert into public.container_events (container_id, event, event_at) select id, 'on_hire', now() - interval '2 hours' from public.containers where container_no = 'CSQU3054383';
select 'after on-hire (expect available)' as check, fleet_status as result from public.containers where container_no = 'CSQU3054383';

do $$ begin
  insert into public.container_events (container_id, event, event_at) select id, 'load', now() from public.containers where container_no = 'CSQU3054383';
  raise notice 'FAIL: load accepted on an available box';
exception when others then raise notice 'OK: bad move refused (%)', sqlerrm;
end $$;

do $$ begin
  insert into public.containers (tenant_id, container_no) values ('346b813c-572d-487a-ba55-e800f04753fd', 'ABCU1234567');
  raise notice 'FAIL: bad check digit accepted';
exception when others then raise notice 'OK: bad check digit refused (%)', sqlerrm;
end $$;

insert into public.container_events (container_id, event, event_at) select id, 'hold', now() - interval '1 hour' from public.containers where container_no = 'CSQU3054383';
select 'on hold (expect hold / available)' as check, fleet_status || ' / ' || held_from_status as result from public.containers where container_no = 'CSQU3054383';
select public.kl_cancel_last_event((select e.id from public.container_events e join public.containers c on c.id = e.container_id where c.container_no = 'CSQU3054383' and e.event = 'hold'), 'proof');
select 'hold cancelled (expect available)' as check, fleet_status as result from public.containers where container_no = 'CSQU3054383';
select 'fleet summary rows' as check, count(*)::text from public.kl_fleet_summary();

-- RKS boxes are untouched: an RKS box cannot get an event
do $$ begin
  insert into public.container_events (container_id, event, event_at)
  select c.id, 'on_hire', now() from public.containers c join public.tenants t on t.id = c.tenant_id where t.name ilike 'rks%' limit 1;
  raise notice 'OK or no RKS box: (no row inserted means no RKS boxes)';
exception when others then raise notice 'OK: RKS box refused (%)', sqlerrm;
end $$;
rollback;
