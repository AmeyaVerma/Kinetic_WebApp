-- Read-only proof for 1276 (run from supabase/migrations with psql). Everything is rolled back.
begin;
\i 1276_booking_customer_follows_party.sql

-- 1. No booking's customer_id differs from its booking party any more
select case when count(*) = 0 then 'PROOF OK: every booking''s customer_id matches its booking party'
            else 'PROOF FAILED: ' || count(*) || ' bookings still out of step' end as link_check
  from public.ff_shipments where booking_party_id is not null and customer_id is distinct from booking_party_id::text;

-- 2. Trident's booking no longer shows for Nitco in the RKS customer portal's ownership test
select case when not exists (select 1 from public.ff_shipments where ref = 'RKSF2627000036'
                               and customer_id = '3a50ed25-951d-4c85-b3e6-6458e7178552')
            then 'PROOF OK: RKSF2627000036 now links only to TRIDENT' else 'PROOF FAILED: 036 still linked to Nitco' end as trident_check;

-- 3. Changing the Booking party on a booking moves customer_id with it (as the database owner, then rolled back)
create temp table moved on commit drop as
select s.id, (select p.id from public.parties p where p.tenant_id = s.tenant_id and p.id <> s.booking_party_id and not coalesce(p.is_test, false) order by p.created_at limit 1) as other
  from public.ff_shipments s where s.deleted_at is null and coalesce(s.is_test, false) = false and s.closed_at is null
 order by s.created_at desc limit 1;
do $$ begin
  perform set_config('app.key_change', '1', true);
  update public.ff_shipments s set booking_party_id = m.other from moved m where s.id = m.id;
end $$;
select case when s.customer_id = m.other::text then 'PROOF OK: customer_id followed the new booking party'
            else 'PROOF FAILED: customer_id stayed ' || coalesce(s.customer_id, 'null') end as follow_check
  from public.ff_shipments s join moved m on m.id = s.id;

-- 4. A save that sends the old customer_id with an unchanged booking party is corrected, not refused
do $$ begin
  update public.ff_shipments s set customer_id = 'stale-value' from moved m where s.id = m.id;
end $$;
select case when s.customer_id = s.booking_party_id::text then 'PROOF OK: a stale customer_id is replaced on save'
            else 'PROOF FAILED: stale customer_id kept' end as stale_check
  from public.ff_shipments s join moved m on m.id = s.id;

rollback;

-- 5. (separate, read-only) Every open, not-on-hold booking is on its customer's Arrival sheet, per customer and type.
-- Runs as an RKS admin; an Import whose empty container is back at the depot leaves the sheet by design.
begin;
select set_config('request.jwt.claims', json_build_object('sub', (
  select m.user_id from public.memberships m join public.tenants t on t.id = m.tenant_id join public.profiles p on p.id = m.user_id
   where t.name = 'RKS Global Logistics' and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1),
  'role', 'authenticated')::text, true), set_config('request.headers', '{}', true);
set local role authenticated;
with open_b as (
  select s.customer_name, s.booking_type
    from public.ff_shipments s
   where s.tenant_id = public.auth_tenant_id() and s.deleted_at is null and s.is_test = false and s.parent_id is null
     and s.closed_at is null and not coalesce(s.on_hold, false)
     and (s.booking_type = 'Import' or not coalesce(s.lc_closed, false))
     and (s.booking_type <> 'Import' or (select e.eff from public.ff_step_eff(s.id) e where e.step_code = 'imp_empty_drop') is null)
), per as (
  select customer_name, booking_type, count(*) as should_show,
         jsonb_array_length(public.dsr_arrival_sheet(customer_name, booking_type)) as on_sheet
    from open_b group by 1, 2
)
select case when bool_and(should_show = on_sheet) then 'PROOF OK: all ' || sum(should_show) || ' open bookings of ' || count(*) || ' customer sheets are on their Arrival sheet'
            else 'PROOF FAILED: ' || string_agg(customer_name || ' ' || booking_type || ' ' || on_sheet || '/' || should_show, ', ') filter (where should_show <> on_sheet) end as sheet_check
  from per;
rollback;
