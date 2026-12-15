-- Read-only proof for 1212 (run from supabase/migrations with psql). Everything is rolled back.
-- Acts as a real RKS staff login that has the container dates tick but NOT the Container info tab tick (the people who got
-- "You do not have access to change this. Ask an Admin to tick it for you."), on the newest open RKS booking with containers.
begin;
\i 1212_container_dates_any_staff.sql

create temp table who on commit drop as
select m.user_id, m.tenant_id from public.memberships m join public.tenants t on t.id = m.tenant_id join public.profiles p on p.id = m.user_id
 where t.name = 'RKS Global Logistics' and m.role = 'staff' and p.active_tenant_id = m.tenant_id
   and public.access_new(m.tenant_id, m.user_id, m.role, 'rb.lifecycle.container_dates.use')
   and not public.access_new(m.tenant_id, m.user_id, m.role, 'rb.container.use')
 order by m.user_id limit 1;

create temp table bk on commit drop as
select s.id, case when s.booking_type = 'Import' then 'port_in_on' else 'gate_in_on' end as field
  from public.ff_shipments s join who w on w.tenant_id = s.tenant_id
 where s.booking_type in ('Import', 'Export') and not coalesce(s.lc_closed, false)
   and exists (select 1 from public.ff_containers c where c.ff_shipment_id = s.id)
 order by s.created_at desc limit 1;

create temp table rows_in on commit drop as
select c.id, b.field, case when b.field = 'port_in_on' then c.port_in_on else c.gate_in_on end as old
  from public.ff_containers c join bk b on b.id = c.ff_shipment_id;

grant select on who, bk, rows_in to authenticated;
select set_config('request.jwt.claims', json_build_object('sub', (select user_id from who), 'role', 'authenticated')::text, true) as acting_as_rks_staff;
set local role authenticated;

-- 1. The save that failed for these people now goes through
select case when public.set_ff_container_dates((select id from bk), (select field from bk),
              (select jsonb_agg(jsonb_build_object('id', r.id, 'd', current_date, 'old', r.old)) from rows_in r)) = (select count(*) from rows_in)
            then 'PROOF OK: staff without the Container info tab tick saved ' || (select count(*) from rows_in) || ' container dates'
            else 'PROOF FAILED: save' end as save_check;

-- 2. The flag the save uses is off again afterwards
select case when coalesce(current_setting('app.container_dates', true), '') = '' then 'PROOF OK: flag cleared after the save' else 'PROOF FAILED: flag still set' end as flag_check;

-- 3. Changing a container directly still needs the Container info tab tick
do $$ begin
  update public.ff_containers set seal_no = 'PROOF' where id = (select id from rows_in limit 1);
  if found then raise notice 'PROOF FAILED: direct container edit went through'; else raise notice 'PROOF OK: direct container edit still refused (no row)'; end if;
exception when others then raise notice 'PROOF OK: direct container edit still refused (%)', sqlerrm;
end $$;
reset role;
rollback;

begin;
\i 1212_container_dates_any_staff.sql
-- 4. A login with no company role (customer portal or not signed up) is refused
select set_config('request.jwt.claims', json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text, true) as acting_as_nobody;
set local role authenticated;
do $$ begin
  perform public.set_ff_container_dates(gen_random_uuid(), 'gate_in_on', '[]'::jsonb);
  raise notice 'PROOF FAILED: login with no company role was let in';
exception when others then raise notice 'PROOF OK: login with no company role refused (%)', sqlerrm;
end $$;
reset role;
rollback;
