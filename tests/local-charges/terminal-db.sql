-- Terminal tariff (4024) on a throwaway copy: Admins change it, Accounts see it, the rest and the other companies are refused; history; Our tariff's port list. Everything rolls back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/local-charges/terminal-db.sql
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
  other constant uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd'; -- containers, no accounts right
  id1 uuid; id2 uuid; j jsonb; t jsonb; ag uuid; nsa uuid; g20 uuid;
  body jsonb := '{"code":"testt","name":"Test terminal","place":"Nhava Sheva","from":"2020-01-01","charges":[{"name":"Toll","part":"charge","cur":"INR","a20":100,"a40":200},{"name":"Berth hire","part":"charge","cur":"USD","a20":0.0053,"a40":null,"one":"one rate"}],"storage":[{"title":"Loaded import","cur":"USD","days":[{"d":"First 3 days","a20":0,"a40":0},{"d":"Above 3 days","a20":9.33,"a40":18.66}]}]}';
begin
  perform pg_temp.act(sid, kin);
  id1 := public.kl_tt_save(body);
  select x into t from jsonb_array_elements(public.kl_tt_list() -> 'terminals') x where x ->> 'code' = 'TESTT';
  perform pg_temp.eq('saved and read back', t #>> '{charges,1,a20}', '0.0053'); perform pg_temp.eq('an Admin may edit', public.kl_tt_list() ->> 'can_edit', 'true');
  perform pg_temp.no('the same terminal twice', format('select public.kl_tt_save(%L)', body), '%on the list already%');
  perform pg_temp.eq('the same again changes nothing', public.kl_tt_save(body || jsonb_build_object('opened', id1))::text, id1::text);
  id2 := public.kl_tt_save(jsonb_set(body, '{charges,0,a20}', '150') || jsonb_build_object('opened', id1, 'from', '2021-01-01'));
  select x into t from jsonb_array_elements(public.kl_tt_list('2020-06-01') -> 'terminals') x where x ->> 'code' = 'TESTT';
  perform pg_temp.eq('the old day has the old rate', t #>> '{charges,0,a20}', '100'); perform pg_temp.eq('and names the next date', t ->> 'next', '2021-01-01');
  select x into t from jsonb_array_elements(public.kl_tt_list() -> 'terminals') x where x ->> 'code' = 'TESTT';
  perform pg_temp.eq('today has the new one', t #>> '{charges,0,a20}', '150');
  perform public.kl_tt_save(jsonb_set(body, '{charges,0,a20}', '160') || jsonb_build_object('opened', id2, 'from', '2021-01-01'));
  perform pg_temp.no('opened before somebody else saved', format('select public.kl_tt_save(%L)', body || jsonb_build_object('opened', id2, 'from', '2022-01-01')), '%saved by somebody else%');
  perform pg_temp.eq('three in the history', jsonb_array_length(public.kl_tt_history('TESTT'))::text, '3');
  perform pg_temp.no('a word is no amount', format('select public.kl_tt_save(%L)', jsonb_set(body, '{charges,0,a20}', '"abc"') || '{"code":"TESTX"}'), '%not an amount%');
  perform pg_temp.no('below zero', format('select public.kl_tt_save(%L)', jsonb_set(body, '{storage,0,days,1,a40}', '-1') || '{"code":"TESTX"}'), '%not an amount%');
  perform pg_temp.no('no direct read, Admin too', 'select count(*) from public.kl_terminal_tariffs', '%permission denied%');
  -- Our tariff's ports: an agent's rates are counted beside the standard ones
  select id into nsa from public.sea_ports where tenant_id = kin and code = 'OMSOH'; select id into g20 from public.container_types where tenant_id = kin and name = '20GP'; select id into ag from public.agents where tenant_id = kin order by name limit 1;
  perform public.lc_port_set(nsa, true);
  perform public.lc_save(jsonb_build_object('port_id', nsa, 'direction', 'Export', 'agent_id', ag, 'valid_from', '2020-01-01', 'rows', jsonb_build_array(jsonb_build_object('name', 'Test THC', 'per', 'container', 'amounts', jsonb_build_object(g20, 61)))));
  select x into t from jsonb_array_elements(public.kl_tariff_ports()) x where x ->> 'id' = nsa::text;
  perform pg_temp.eq('the agent stands at the port', (select a ->> 'charges' from jsonb_array_elements(t -> 'agents') a where a ->> 'id' = ag::text and a ->> 'dir' = 'Export'), '1'); perform pg_temp.eq('no standard one', t ->> 'export', '0');
  -- Accounts: sees, never changes
  perform pg_temp.act(sud, kin);
  perform pg_temp.eq('Accounts sees the tariff', (select count(*)::text from jsonb_array_elements(public.kl_tt_list() -> 'terminals') x where x ->> 'code' = 'TESTT'), '1'); perform pg_temp.eq('Accounts may not edit', public.kl_tt_list() ->> 'can_edit', 'false');
  perform pg_temp.no('Accounts cannot save', format('select public.kl_tt_save(%L)', body), '%Only an Admin%');
  perform pg_temp.act(other, kin);
  perform pg_temp.no('other staff: list', 'select public.kl_tt_list()', '%Admins and Accounts%'); perform pg_temp.no('other staff: history', 'select public.kl_tt_history(''TESTT'')', '%Admins and Accounts%'); perform pg_temp.no('other staff: ports of our tariff', 'select public.kl_tariff_ports()', '%cannot open%');
  perform pg_temp.act(sid, rks);
  perform pg_temp.no('RKS: refused', 'select public.kl_tt_list()', '%Admins and Accounts%'); perform pg_temp.no('RKS: ports refused', 'select public.kl_tariff_ports()', '%for Kinetic%');
  perform set_config('role', 'postgres', true);
  perform pg_temp.no('a saved tariff is not deleted', format('delete from public.kl_terminal_tariffs where id = %L', id1), '%is kept%'); perform pg_temp.no('nor changed', format('update public.kl_terminal_tariffs set name = ''x'' where id = %L', id1), '%is kept%');
end $t$;
rollback;
