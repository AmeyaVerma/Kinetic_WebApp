-- 0808 proof: lane memory lists only older bookings. Run from supabase/migrations as the owner (psql).
-- Makes 3 test bookings for one customer + POL + POD (old, middle, new), checks before/after, rolls back.
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select m.user_id::text from public.memberships m join public.tenants t on t.id = m.tenant_id where t.name ilike 'RKS%' and m.role = 'admin' limit 1), 'role', 'authenticated')::text, true),
       set_config('app.allow_incomplete_booking', '1', true), set_config('app.key_change', '1', true);
create temp table p0808 (tag text, id uuid) on commit drop;
do $$
declare v_t uuid := public.auth_tenant_id(); v_party uuid := gen_random_uuid(); v_pol uuid := gen_random_uuid(); v_pod uuid := gen_random_uuid(); r record; v_id uuid;
begin
  if v_t is null then raise exception 'PROOF SETUP: no RKS admin found to run as'; end if;
  for r in select * from (values ('old', 30), ('middle', 20), ('new', 10)) v(tag, days) loop
    insert into public.ff_shipments (tenant_id, booking_type, mode, customer_name, port_of_loading, destination, booking_party_id, port_of_loading_id, destination_port_id, is_test, created_at)
    values (v_t, 'Export', 'Sea FCL', 'M6 PROOF', 'Nhava Sheva', 'Jebel Ali', v_party, v_pol, v_pod, false, now() - make_interval(days => r.days))
    returning id into v_id;
    insert into p0808 values (r.tag, v_id);
  end loop;
end $$;
create temp table p0808_before on commit drop as
select p.tag, (select count(*) from public.rks_lane_memory(p.id)) as n,
       (select count(*) from public.rks_lane_memory(p.id) l join public.ff_shipments f on f.id = l.ff_id
         where f.created_at > (select created_at from public.ff_shipments where id = p.id)) as newer
  from p0808 p;
select 'before' as stage, * from p0808_before order by tag;
\i 0808_lane_memory_older_only.sql
create temp table p0808_after on commit drop as
select p.tag, (select count(*) from public.rks_lane_memory(p.id)) as n,
       (select count(*) from public.rks_lane_memory(p.id) l join public.ff_shipments f on f.id = l.ff_id
         where f.created_at > (select created_at from public.ff_shipments where id = p.id)) as newer
  from p0808 p;
select 'after' as stage, * from p0808_after order by tag;
do $$
begin
  if (select sum(newer) from p0808_before) = 0 then raise exception 'PROOF SETUP: before should list newer bookings'; end if;
  if (select sum(newer) from p0808_after) <> 0 then raise exception 'PROOF FAILED: newer bookings still listed'; end if;
  if (select n from p0808_after where tag = 'old') <> 0 then raise exception 'PROOF FAILED: oldest booking should list nothing'; end if;
  if (select n from p0808_after where tag = 'middle') <> 1 then raise exception 'PROOF FAILED: middle booking should list 1'; end if;
  if (select n from p0808_after where tag = 'new') <> 2 then raise exception 'PROOF FAILED: newest booking should list 2'; end if;
end $$;
select 'checks passed' as result;
rollback;
