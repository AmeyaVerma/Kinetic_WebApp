-- 3739, 3700, 3626, 3629: one stage, one party name and one person on every page. LOCAL copy; rolled back.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/report-stage-db.sql
\set QUIET 1
begin;
do $$ declare k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; n int; j jsonb; w text; t uuid := gen_random_uuid(); r jsonb;
begin
  set local session_replication_role = replica;
  -- its planned day has passed and nothing is entered: it is still Booked
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, eta, container_type, container_qty, workflow_status, booking_party_name, consignee)
    values (t, k, 'TSTG-1', 'nvocc', 'Export', 'NHAVA SHEVA', 'Jebel Ali', current_date - 9, now() - interval '3 days', now() + interval '4 days', '20GP', 1, 'Booked', 'TEST PARTY', 'TEST CONSIGNEE');
  set local session_replication_role = origin;
  j := public._nv_report_bookings(k);
  select x into r from jsonb_array_elements(j) x where x ->> 'id' = t::text;
  if (r ->> 'st')::int is distinct from 0 or (r ->> 'closed')::boolean then raise exception 'a booking nobody marked as sailed is not Booked in the report: % %', r ->> 'st', r ->> 'closed'; end if;
  select count(*) into n from jsonb_array_elements(j) x left join public._kl_stages(k, null) s on s.booking_id = (x ->> 'id')::uuid
   where s.stage_no is distinct from (x ->> 'st')::int or s.closed is distinct from (x ->> 'closed')::boolean;
  if n > 0 then raise exception '% bookings have another stage in the Company report', n; end if;
  if exists (select 1 from public.tenants where company_kind <> 'kinetic' and jsonb_array_length(public._nv_report_bookings(id)) > 0) then raise exception 'NVOCC bookings outside Kinetic'; end if;
  -- the date question goes to the containers person in both checks
  select string_agg(distinct who, ', ') into w from public.rks_check_rules where code in ('mk_ask', 'kl_ask');
  if w is distinct from 'Dhananjay' then raise exception 'Did it sail is given to %', w; end if;
  if exists (select 1 from public.rks_check_rules where code in ('kl_no_invoice', 'mk_no_invoice') and title not ilike '%open%') then raise exception 'the checks do not say that they hold open bookings only'; end if;
end $$;
-- My work names the party of the booking, as the list and the morning summary do
do $$ begin
  update public.profiles set active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' where id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  perform set_config('request.jwt.claims', '{"sub":"8b16fab2-7df4-442e-adf7-4275c75bc2cd","role":"authenticated"}', true); perform set_config('role', 'authenticated', true);
end $$;
do $$ declare v jsonb := public.kl_my_work(); x jsonb;
begin
  select y into x from jsonb_path_query(v, '$.** ? (@.ref == "TSTG-1")') y limit 1;
  if x ->> 'customer' is distinct from 'TEST PARTY' then raise exception 'My work names %', coalesce(x ->> 'customer', 'nobody'); end if;
end $$;
rollback;
\echo report-stage ok
