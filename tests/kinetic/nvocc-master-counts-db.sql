-- NVOCC bookings in the Agents and Parties lists (4041) on a throwaway copy. Everything rolls back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/kinetic/nvocc-master-counts-db.sql
\set QUIET on
begin;
create function pg_temp.act(p_who uuid, p_ten uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true);
  update public.profiles set active_tenant_id = p_ten where id = p_who;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.db() returns void language sql as $$ select set_config('role', 'postgres', true) $$;
create function pg_temp.eq(p_what text, a text, b text) returns void language plpgsql as $$ begin
  if a is distinct from b then raise exception 'FAILED %: got %, expected %', p_what, a, b; end if; raise notice 'ok   %', p_what; end $$;
grant execute on all functions in schema pg_temp to authenticated;
do $t$
declare
  rks constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kin constant uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  sid constant uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; dha constant uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  pa uuid; pb uuid; ag uuid; j jsonb; v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  insert into public.parties (tenant_id, legal_name, display_name) values (kin, 'TEST-4041 Importer', 'TEST-4041 Importer') returning id into pa;
  insert into public.parties (tenant_id, legal_name, display_name) values (kin, 'TEST-4041 Exporter', 'TEST-4041 Exporter') returning id into pb;
  insert into public.agents (tenant_id, name) values (kin, 'TEST-4041 Agent') returning id into ag;
  insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_id, booking_party_name, consignee, shipper, booking_date, container_qty, container_type, pod_agent_id, origin_agent_id, is_test) values
    (kin, 'TEST-4041-1', 'nvocc', 'Import', pa::text, null, 'Somebody else', null, v_day, 2, '40HC', ag, ag::text, false),      -- linked; the agent stands at both ends and counts once
    (kin, 'TEST-4041-2', 'nvocc', 'Import', null, 'Overseas shipper not in the list', 'test-4041 importer ', null, v_day - 800, 1, '20GP', null, ag::text, false), -- by the consignee's name, an older year
    (kin, 'TEST-4041-3', 'nvocc', 'Export', null, 'TEST-4041 EXPORTER', null, null, v_day, 1, '20GP', null, 'not a number', false), -- by the booking party's name
    (kin, 'TEST-4041-4', 'nvocc', 'Import', pa::text, null, null, null, v_day, 1, '20GP', ag, null, true);                         -- a test booking never counts
  perform pg_temp.act(sid, kin); j := public.kl_nvocc_master_counts();
  perform pg_temp.eq('importer: linked and by name', (select concat_ws(' ', x ->> 'total', x ->> 'fy', x ->> 'open', x ->> 'last', x ->> 'imp', x ->> 'exp') from jsonb_array_elements(j -> 'parties') x where x ->> 'id' = pa::text), concat_ws(' ', 2, 1, 2, v_day, 'true', 'false'));
  perform pg_temp.eq('exporter: by the booking party''s name', (select x ->> 'total' from jsonb_array_elements(j -> 'parties') x where x ->> 'id' = pb::text), '1');
  perform pg_temp.eq('agent: once per booking, boxes and TEU of this year', (select concat_ws(' ', x ->> 'total', x ->> 'fy', x ->> 'boxes', x ->> 'teu', x ->> 'last') from jsonb_array_elements(j -> 'agents') x where x ->> 'id' = ag::text), concat_ws(' ', 2, 1, 2, 4, v_day));
  perform pg_temp.act(dha, kin); perform pg_temp.eq('staff who read NVOCC bookings get the counts', (public.kl_nvocc_master_counts() is not null)::text, 'true');
  perform pg_temp.act(sid, rks); perform pg_temp.eq('nothing at RKS', public.kl_nvocc_master_counts()::text, null);
  perform pg_temp.db(); perform set_config('request.jwt.claims', '', true); perform pg_temp.eq('nothing without a login', public.kl_nvocc_master_counts()::text, null);
  perform pg_temp.eq('not open to visitors', has_function_privilege('anon', 'public.kl_nvocc_master_counts()', 'execute')::text, 'false');
end $t$;
rollback;
