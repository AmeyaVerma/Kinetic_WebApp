-- Rolled-back proof for 0800 (stage engine). Run from supabase/migrations with psql as the owner. Ends in ROLLBACK: nothing stays.
-- Reads as an RKS Admin (the claims are set inside the transaction only). Changes no booking.
begin;
\i 0800_booking_stage_engine.sql

do $$
declare t uuid; a uuid;
begin
  select id into t from public.tenants where name ilike 'rks%' order by created_at limit 1;
  select m.user_id into a from public.memberships m join public.profiles p on p.id = m.user_id and p.status = 'Active'
   where m.tenant_id = t and m.role = 'admin' limit 1;
  if a is null then raise exception 'PROOF: no active RKS Admin found'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.profiles set active_tenant_id = t where id = a;
end $$;

-- BEFORE: what the old fields said (stage text stuck, lc_stage mostly "Not started")
select 'before: old stage column' as what, coalesce(stage, '(blank)') as value, count(*) as n
  from public.ff_shipments_read() where not is_test and parent_id is null group by 2 order by 3 desc;
select 'before: old rks_in_transit rule (on board/sailed tick, no discharge tick)' as what, count(*) as n
  from public.ff_shipments_read() f
 where not f.is_test and f.parent_id is null and not coalesce(f.lc_closed, false)
   and exists (select 1 from public.ff_lifecycle_ticks k where k.ff_shipment_id = f.id and k.unticked_at is null and not coalesce(k.skipped, false) and k.step_name ~* '(on board|sailed)')
   and not exists (select 1 from public.ff_lifecycle_ticks k where k.ff_shipment_id = f.id and k.unticked_at is null and not coalesce(k.skipped, false) and k.step_name ~* '(discharged|arrived)');

-- AFTER: the engine
select 'after: status' as what, s.status, s.booking_dir, count(*) as n
  from (select x.status, f.booking_type as booking_dir from public.rks_booking_stages() x join public.ff_shipments_read() f on f.id = x.ff_id
         where not x.is_test and not x.is_child) s group by 2, 3 order by 3, 4 desc;
select 'after: rks_in_transit (Home "On the water")' as what, count(*) as n from public.rks_in_transit();

-- checks
do $$
declare n_read bigint; n_eng bigint; bad bigint;
begin
  select count(*) into n_read from public.ff_shipments_read();
  select count(*) into n_eng from public.rks_booking_stages();
  if n_read <> n_eng then raise exception 'PROOF FAILED: engine gives % rows, masked read gives %', n_eng, n_read; end if;
  select count(*) into bad from public.rks_booking_stages() where on_water and stage_no not in (1, 2);
  if bad > 0 then raise exception 'PROOF FAILED: % rows on the water outside stages 1-2', bad; end if;
  select count(*) into bad from public.rks_booking_stages() x join public.ff_shipments_read() f on f.id = x.ff_id where x.by_date and f.booking_type <> 'Import';
  if bad > 0 then raise exception 'PROOF FAILED: % non-import rows moved by date', bad; end if;
  select count(*) into bad from public.rks_booking_stages() x join public.ff_shipments_read() f on f.id = x.ff_id
   where (coalesce(f.lc_closed, false) or f.closed_at is not null) and x.stage_no <> 4;
  if bad > 0 then raise exception 'PROOF FAILED: % closed bookings not Delivered', bad; end if;
  select count(*) into bad from public.rks_booking_stages(null) x where x.eta_passed_not_arrived and x.stage_no >= 3;
  if bad > 0 then raise exception 'PROOF FAILED: % arrived rows flagged ETA passed', bad; end if;
  select count(*) into bad from public.rks_in_transit() t left join public.rks_booking_stages() x on x.ff_id = t.ff_id where not coalesce(x.on_water, false);
  if bad > 0 then raise exception 'PROOF FAILED: rks_in_transit disagrees with the engine'; end if;
  if (select count(*) from public.rks_booking_stage((select id from public.ff_shipments_read() limit 1))) > 1 then raise exception 'PROOF FAILED: single read gave more than one row'; end if;
end $$;

-- the list itself, for a look (booking, direction, ETD, ETA, stage, status, by date, flags)
select f.ref, f.booking_type, x.etd, x.eta, x.stage, x.status, x.by_date, x.etd_passed_not_sailed, x.eta_passed_not_arrived
  from public.rks_booking_stages() x join public.ff_shipments_read() f on f.id = x.ff_id
 where not x.is_test and not x.is_child order by f.ref;

-- no caller, no rows (anon / signed out)
select set_config('request.jwt.claims', '', true);
select 'signed out sees nothing' as check, count(*) = 0 as ok from public.rks_booking_stages();
rollback;
