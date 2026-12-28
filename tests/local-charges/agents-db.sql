-- Local charges per agent (4011) on a throwaway copy: order customer > agent > standard, per container type, rights, RKS refused. Everything rolls back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/local-charges/agents-db.sql
\set QUIET on
begin;
create function pg_temp.act(p_who uuid, p_ten uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true);
  update public.profiles set active_tenant_id = p_ten where id = p_who;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.eq(p_what text, a text, b text) returns void language plpgsql as $$ begin
  if a is distinct from b then raise exception 'FAILED %: got %, expected %', p_what, a, b; end if; raise notice 'ok   %', p_what; end $$;
create function pg_temp.no(p_what text, p_sql text, p_like text) returns void language plpgsql as $$ begin
  begin execute p_sql; exception when others then
    if sqlerrm ilike p_like then raise notice 'ok   %', p_what; return; end if;
    raise exception 'FAILED %: refused with "%"', p_what, sqlerrm; end;
  raise exception 'FAILED %: was allowed', p_what; end $$;
grant execute on all functions in schema pg_temp to authenticated;
do $t$
declare
  rks constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kin constant uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  sid constant uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; sud constant uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  bk public.bookings%rowtype; nsa uuid; a1 uuid; a2 uuid; pty uuid; g20 uuid; h40 uuid; th uuid; j jsonb; d date := '2020-01-01'; v_day date;
begin
  select id into a1 from public.agents where tenant_id = kin order by name limit 1; select id into a2 from public.agents where tenant_id = kin and id <> a1 order by name limit 1;
  select id into nsa from public.sea_ports where tenant_id = kin and code = 'INNSA'; select id into g20 from public.container_types where tenant_id = kin and name = '20GP'; select id into h40 from public.container_types where tenant_id = kin and name = '40HC';
  select b.* into bk from public.bookings b where b.tenant_id = kin and b.direction = 'Export' and b.pol ilike 'nhava%' and b.booking_party_id ~ '^[0-9a-f-]{36}$'
    and exists (select 1 from public._lc_boxes(kin, null, b.id) x where x.type_id in (g20, h40)) and not exists (select 1 from public.invoices i where i.booking_id = b.id) limit 1;
  if bk.id is null then raise exception 'no booking to test on'; end if; pty := bk.booking_party_id::uuid;
  perform set_config('session_replication_role', 'replica', true);
  update public.bookings set pod_agent_id = null, destination_agent_id = null, origin_agent_id = null where id = bk.id; perform set_config('session_replication_role', 'origin', true);
  delete from public.lc_ports where false;
  perform pg_temp.act(sid, kin); perform public.lc_port_set(nsa, true);
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'valid_from', d, 'rows', jsonb_build_array(jsonb_build_object('name', 'Agent test THC', 'per', 'container', 'amounts', jsonb_build_object(g20, 1000, h40, 2000)))));
  j := public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'agent_id', a1, 'valid_from', d, 'rows', jsonb_build_array(jsonb_build_object('name', 'Agent test THC', 'per', 'container', 'amounts', jsonb_build_object(g20, 1100, h40, 2200)))));
  perform pg_temp.eq('saved for the agent', j ->> 'saved', '1');
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'agent_id', a2, 'valid_from', d, 'rows', jsonb_build_array(jsonb_build_object('name', 'Agent test THC', 'per', 'container', 'amounts', jsonb_build_object(g20, 1500)))));
  -- the sheets
  j := public.lc_sheet(nsa, 'Export', null, null, a1); perform pg_temp.eq('sheet of agent 1', (select concat_ws(' ', (z -> 'amounts' ->> g20::text)::float, (z -> 'std_amounts' ->> g20::text)::float, z ->> 'own') from jsonb_array_elements(j -> 'rows') z where z ->> 'name' ilike 'agent test thc'), '1100 1000 true');
  j := public.lc_sheet(nsa, 'Export', null, null, a2); perform pg_temp.eq('agent 2: 40HC follows the standard', (select concat_ws(' ', (z -> 'amounts' ->> g20::text)::float, (z -> 'amounts' ->> h40::text)::float) from jsonb_array_elements(j -> 'rows') z where z ->> 'name' ilike 'agent test thc'), '1500 2000');
  j := public.lc_sheet(nsa, 'Export'); perform pg_temp.eq('standard untouched, both agents listed', (select (z -> 'amounts' ->> g20::text)::float::text from jsonb_array_elements(j -> 'rows') z where z ->> 'name' ilike 'agent test thc') || ' ' || jsonb_array_length(j -> 'agents'), '1000 2');
  perform pg_temp.eq('import is a sheet of its own', (select count(*)::text from jsonb_array_elements(public.lc_sheet(nsa, 'Import', null, null, a1) -> 'rows') z where (z ->> 'own')::boolean), '0');
  perform pg_temp.eq('history of the agent only', jsonb_array_length(public.lc_history(nsa, 'Export', null, a1))::text, '1');
  -- the finder
  perform set_config('role', 'postgres', true); select id into th from public.lc_charges where tenant_id = kin and name = 'Agent test THC';
  perform pg_temp.eq('no agent: standard', (select amount::float::text from public._lc_resolve(kin, pty, nsa, 'Export', g20, current_date) where charge_id = th), '1000');
  perform pg_temp.eq('agent before standard', (select amount::float || ' ' || by_agent from public._lc_resolve(kin, pty, nsa, 'Export', g20, current_date, a1) where charge_id = th), '1100 true');
  -- a booking, before and after it has an agent
  select day into v_day from public._lc_facts(kin, null, bk.id);
  perform pg_temp.act(sid, kin); j := public.lc_for_invoice(null, bk.id, pty);
  perform pg_temp.eq('booking without an agent: standard, and it says so', (select string_agg(distinct case when z ->> 'uom' = '20GP' then ((z ->> 'rate')::float / 1000)::text else ((z ->> 'rate')::float / 2000)::text end, ',') from jsonb_array_elements(j -> 'lines') z where z ->> 'charge_id' = th::text) || ' ' || (j ->> 'notes' like '%has no agent%'), '1 true');
  perform set_config('role', 'postgres', true); perform set_config('session_replication_role', 'replica', true); update public.bookings set pod_agent_id = a1 where id = bk.id; perform set_config('session_replication_role', 'origin', true);
  perform pg_temp.act(sid, kin); j := public.lc_for_invoice(null, bk.id, pty);
  perform pg_temp.eq('booking of agent 1: his rates', (select string_agg(distinct case when z ->> 'uom' = '20GP' then ((z ->> 'rate')::float / 1100)::text else ((z ->> 'rate')::float / 2200)::text end || (z ->> 'agent'), ',') from jsonb_array_elements(j -> 'lines') z where z ->> 'charge_id' = th::text) || ' ' || (j ->> 'notes' like '%Rates of agent%'), '1true true');
  j := public.lc_check_lines(null, bk.id, pty, null, '[{"i":0,"name":"Agent test THC","uom":"20GP","qty":1,"rate":1000,"currency":"INR"}]');
  perform pg_temp.eq('the check compares with the agent rate', (j -> 'rows' -> 0 ->> 'agreed')::float || ' ' || (j -> 'rows' -> 0 ->> 'diff')::float, '1100 -100');
  -- the customer's own rate wins
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'party_id', pty, 'valid_from', d, 'rows', jsonb_build_array(jsonb_build_object('name', 'Agent test THC', 'per', 'container', 'amounts', jsonb_build_object(g20, 900)))));
  perform set_config('role', 'postgres', true);
  perform pg_temp.eq('customer before agent, per container type', (select string_agg(amount::float::text, ' ' order by amount) from public._lc_resolve(kin, pty, nsa, 'Export', null, current_date, a1) where charge_id = th), '900 2200');
  -- rights and the other company
  perform pg_temp.act(sid, kin);
  perform pg_temp.no('a customer and an agent at once', format('select public.lc_save(%L)', jsonb_build_object('port_id', nsa, 'direction', 'Export', 'party_id', pty, 'agent_id', a1, 'valid_from', d, 'rows', '[]'::jsonb)), 'That agent%');
  perform pg_temp.act(sud, kin); perform pg_temp.no('staff cannot save', format('select public.lc_save(%L)', jsonb_build_object('port_id', nsa, 'agent_id', a1)), 'Only an Admin%'); perform pg_temp.no('staff cannot see', format('select public.lc_agent(%L)', a1), 'You cannot open%');
  perform set_config('role', 'postgres', true); select id into a2 from public.agents where tenant_id = rks limit 1; select id into nsa from public.sea_ports where tenant_id = rks and code = 'INNSA';
  perform pg_temp.act(sid, rks); perform public.lc_port_set(nsa, true);
  perform pg_temp.no('RKS: no agent page', format('select public.lc_agent(%L)', coalesce(a2, a1)), 'That agent%');
  perform pg_temp.no('RKS: no agent rates', format('select public.lc_save(%L)', jsonb_build_object('port_id', nsa, 'direction', 'Export', 'agent_id', coalesce(a2, a1), 'valid_from', d, 'rows', '[]'::jsonb)), 'That agent%');
  perform pg_temp.eq('RKS: no agents list', public.lc_sheet(nsa, 'Export') ->> 'agents', '[]');
end $t$;
rollback;
