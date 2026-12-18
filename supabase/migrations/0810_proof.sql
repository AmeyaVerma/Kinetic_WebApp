-- 0810 proof: "People on this booking" includes everyone who acted. Run from supabase/migrations as the owner (psql).
-- An RKS admin makes a test booking; a tick and a comment are stored as made by a second colleague. Before 0810 only the owner
-- (and Accounts) show; after, the colleague shows with "Lifecycle · Comments". Rolled back.
begin;
create temp table p0810_u on commit drop as
select (select m.user_id from public.memberships m join public.tenants t on t.id = m.tenant_id where t.name ilike 'RKS%' and m.role = 'admin' order by m.user_id limit 1) as owner_id,
       (select m.user_id from public.memberships m join public.tenants t on t.id = m.tenant_id where t.name ilike 'RKS%' and m.role not in ('admin', 'customer', 'agent', 'finance') order by m.user_id limit 1) as staff_id;
select set_config('request.jwt.claims', json_build_object('sub', (select owner_id::text from p0810_u), 'role', 'authenticated')::text, true),
       set_config('app.allow_incomplete_booking', '1', true), set_config('app.lifecycle_apply', '1', true);
create temp table p0810_b on commit drop as select null::uuid as id;
do $$
declare v_t uuid := public.auth_tenant_id(); v_ff uuid; v_staff uuid := (select staff_id from p0810_u);
begin
  if v_t is null or v_staff is null then raise exception 'PROOF SETUP: needs an RKS admin and one RKS staff member'; end if;
  insert into public.ff_shipments (tenant_id, booking_type, mode, customer_name, port_of_loading, destination, is_test)
  values (v_t, 'Import', 'Sea FCL', 'M6 PROOF 0810', 'Gemlik', 'Nhava Sheva', false) returning id into v_ff;
  update p0810_b set id = v_ff;
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, ticked_by, ticked_by_name)
  select v_t, v_ff, s.id, s.name, s.direction, current_date, v_staff, 'Proof staff' from public.lifecycle_steps s
   where s.tenant_id = v_t and s.direction = 'Import' and s.active order by s.seq offset 1 limit 1;
  insert into public.record_comments (tenant_id, table_name, record_id, author_id, author_name, body, mentions)
  values (v_t, 'ff_shipments', v_ff, v_staff, 'Proof staff', 'proof comment', '{}');
end $$;
create temp table p0810_before on commit drop as select * from public.rks_booking_people((select id from p0810_b));
select 'before' as stage, name, why from p0810_before;
\i 0810_booking_people_everyone.sql
create temp table p0810_after on commit drop as select * from public.rks_booking_people((select id from p0810_b));
select 'after' as stage, name, why from p0810_after;
do $$
declare v_staff uuid := (select staff_id from p0810_u); v_owner uuid := (select owner_id from p0810_u);
begin
  if exists (select 1 from p0810_before where user_id = v_staff) then raise exception 'PROOF SETUP: staff already listed before'; end if;
  if (select why from p0810_after where user_id = v_staff) is distinct from 'Lifecycle · Comments' then raise exception 'PROOF FAILED: staff should show as Lifecycle · Comments'; end if;
  if (select why from p0810_after where user_id = v_owner) not like 'Owner%' then raise exception 'PROOF FAILED: owner should still show first as Owner'; end if;
  if (select user_id from p0810_after limit 1) <> v_owner then raise exception 'PROOF FAILED: owner should be first'; end if;
  if exists (select user_id from p0810_after group by user_id having count(*) > 1) then raise exception 'PROOF FAILED: a person is listed twice'; end if;
  if (select count(*) from p0810_before where why = 'Accounts') <> (select count(*) from p0810_after where why = 'Accounts') then raise exception 'PROOF FAILED: Accounts members changed'; end if;
end $$;
select 'checks passed' as result;
rollback;
