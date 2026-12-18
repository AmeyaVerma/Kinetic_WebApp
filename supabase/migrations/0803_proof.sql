-- 0803 proof: run from supabase/migrations as the owner (psql). Applies 0803 inside a transaction, checks it, rolls back.
-- Nothing is kept. Prints the boxes/TEU per booking before (container rows only) and after (the box rule).
begin;

-- before: what Home and the agent screens counted (container rows only)
create temp table p0803_before on commit drop as
select s.id, s.ref, s.number_of_containers::text as booked, s.size_of_container::text as size, s.container_type::text as ctype,
       (select count(*) from public.ff_containers c where c.ff_shipment_id = s.id)::int as rows_n
  from public.ff_shipments s
 where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false) and s.parent_id is null;
select 'bookings with a booked count but no container rows (counted 0 before)' as what,
       count(*) filter (where rows_n = 0 and coalesce(nullif(substring(coalesce(booked, '') from '^\s*([0-9]{1,6})'), '')::int, 0) > 0) as n from p0803_before
union all
select 'bookings with no container rows', count(*) filter (where rows_n = 0) from p0803_before;

\i 0803_booking_boxes_teu.sql

do $$
declare t uuid; a uuid; bad bigint; v jsonb; f uuid;
begin
  -- the helpers
  if public.rks_lead_int('3 x 40''') <> 3 or public.rks_lead_int(null) <> 0 or public.rks_lead_int('abc') <> 0 then raise exception 'PROOF FAILED: rks_lead_int'; end if;
  if public.rks_teu_factor('40''HC') <> 2 or public.rks_teu_factor('22G1') <> 1 or public.rks_teu_factor('L5G1') <> 2 or public.rks_teu_factor('HC') <> 0
    or public.rks_teu_factor('20 FT') <> 1 or public.rks_teu_factor('45G1') <> 2 then raise exception 'PROOF FAILED: rks_teu_factor'; end if;
  if public.rks_own_type('40', 'HC') <> '40''HC' or public.rks_own_type('40''', 'HC') <> '40''HC' or public.rks_own_type(null, null) is not null
    or public.rks_own_type('20', null) <> '20''' then raise exception 'PROOF FAILED: rks_own_type'; end if;

  -- for every RKS booking: boxes = max(container rows, booked count); typed rows keep their type
  select count(*) into bad from p0803_before b
   where (select coalesce(sum(x.n), 0) from public.rks_booking_box_types(b.id) x) <> greatest(b.rows_n, public.rks_lead_int(b.booked));
  if bad > 0 then raise exception 'PROOF FAILED: % bookings where boxes <> max(rows, booked count)', bad; end if;
  select count(*) into bad from p0803_before b
   where b.rows_n = 0 and public.rks_lead_int(b.booked) > 0
     and not exists (select 1 from public.rks_booking_box_types(b.id) x where x.size_type = coalesce(public.rks_own_type(b.size, b.ctype), 'Type not set') and not x.from_rows);
  if bad > 0 then raise exception 'PROOF FAILED: % bookings with no rows do not count booked count x own size', bad; end if;
  select count(*) into bad from public.ff_containers c join p0803_before b on b.id = c.ff_shipment_id
   where btrim(coalesce(c.size_type, '')) <> ''
     and not exists (select 1 from public.rks_booking_box_types(b.id) x where x.size_type = btrim(c.size_type));
  if bad > 0 then raise exception 'PROOF FAILED: % typed container rows lost their type', bad; end if;

  -- as a signed-in RKS Admin: volumes and the agent-rate context
  select tn.id into t from public.tenants tn where public.is_rks_tenant(tn.id) order by tn.created_at limit 1;
  select m.user_id into a from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = t and m.role = 'admin' and p.status = 'Active' order by m.created_at limit 1;
  if a is null then raise notice 'no active RKS admin; signed-in checks skipped'; return; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.profiles set active_tenant_id = t where id = a;

  select count(*) into bad from public.rks_booking_volumes(null) v join p0803_before b on b.id = v.ff_id
   where v.boxes <> greatest(b.rows_n, public.rks_lead_int(b.booked)) or v.teu <> v.n20 + 2 * v.n40 or v.n20 + v.n40 + v.unsized <> v.boxes;
  if bad > 0 then raise exception 'PROOF FAILED: % volume rows do not add up', bad; end if;

  select b.id into f from p0803_before b where b.rows_n = 0 and public.rks_lead_int(b.booked) > 0 limit 1;
  if f is not null then
    v := public.agent_rates_context(f);
    if v is null then raise notice 'agent_rates_context returned nothing for the admin (access gate); context check skipped';
    elsif v->>'types_from' <> 'booked_count' or jsonb_array_length(v->'types') = 0
       or (select sum((e->>'qty')::int) from jsonb_array_elements(v->'types') e) <> (select public.rks_lead_int(b.booked) from p0803_before b where b.id = f)
      then raise exception 'PROOF FAILED: agent_rates_context for a booking with no rows: %', v;
    end if;
  else
    raise notice 'no booking without container rows; agent-rate context check skipped';
  end if;

  -- signed out: nothing
  perform set_config('request.jwt.claims', '', true);
  if exists (select 1 from public.rks_booking_volumes(null)) then raise exception 'PROOF FAILED: signed-out caller sees volumes'; end if;
end $$;

-- after: per booking (first 40)
select b.ref, b.booked, b.size, b.ctype, b.rows_n as container_rows,
       (select string_agg(x.n || ' x ' || x.size_type || case when x.from_rows then '' else ' (booked count)' end, ', ') from public.rks_booking_box_types(b.id) x) as boxes_after
  from p0803_before b order by b.ref limit 40;

select 'checks passed' as result;
rollback;
