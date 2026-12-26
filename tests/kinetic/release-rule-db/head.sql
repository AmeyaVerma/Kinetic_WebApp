\set QUIET 1
\set ON_ERROR_STOP 1
\pset format unaligned
\pset tuples_only on
create or replace function pg_temp.become(u text, t text default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
 perform set_config('role','postgres',true);
 update public.profiles set active_tenant_id=t::uuid where id=u::uuid;
 perform set_config('app.auth_tenant_c','',true);
 perform set_config('request.jwt.claims', json_build_object('sub',u,'role','authenticated')::text,true);
 perform set_config('role','authenticated',true); perform public.auth_tenant_id(); end $$;
create table if not exists pg_temp.t(k text primary key, id uuid);
grant all on pg_temp.t to public;
create or replace function pg_temp.me(n text) returns void language sql as $$ select pg_temp.become(case n when 'sud' then 'be7d3715-3883-4584-82d2-323e96d64cc8' when 'chi' then '0137b53c-1264-43df-82ca-938a564fc977' when 'dha' then '8b16fab2-7df4-442e-adf7-4275c75bc2cd' when 'sid' then '594349ec-eea9-40e1-82c9-3cf75ec36ac2' when 'cap' then '2aee237f-6dc4-4a4a-8fc6-4d77839cd579' when 'see' then '75e73303-a118-4169-a636-e74549d5e03e' end) $$;
create or replace function pg_temp.pg() returns void language sql as $$ select set_config('role','postgres',true), set_config('request.jwt.claims','',true), set_config('app.auth_tenant_c','',true); select null::void $$;
-- want: '' = must work, else part of the refusal
create or replace function pg_temp.t(who text, what text, q text, want text) returns text language plpgsql as $$ declare e text; r text; begin
  if who='pg' then perform pg_temp.pg(); else perform pg_temp.me(who); end if;
  begin execute q into r; exception when others then e := sqlerrm; end;
  if want='' then return case when e is null then 'PASS ' else 'FAIL ' end||who||': '||what||coalesce(' ['||e||']','')||coalesce(' -> '||left(r,300),''); end if;
  return case when e is not null and position(lower(want) in lower(e))>0 then 'PASS ' else 'FAIL ' end||who||' refused: '||what||' ['||coalesce(e,'NOT REFUSED -> '||coalesce(r,''))||']'; end $$;
create or replace function pg_temp.g(k text) returns uuid language sql as $$ select id from pg_temp.t where t.k=$1 $$;
create or replace function pg_temp.p(b text, d text) returns text language sql as $$ select regexp_replace(coalesce(case when d='DO' then kl_do_problem(pg_temp.g(b)) else kl_bl_release_problem(pg_temp.g(b)) end,'(open)'),'KL[A-Z]{2,4}[0-9]+','NO','g') $$;
create or replace function pg_temp.fp(u uuid) returns text language sql security definer as $$ select fingerprint from public.rks_invoice_approvals where id=u $$; create or replace function pg_temp.st(u uuid) returns text language sql security definer as $$ select status from public.rks_invoice_approvals where id=u $$;
