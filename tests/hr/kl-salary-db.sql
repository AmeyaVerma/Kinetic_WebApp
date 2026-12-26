-- A4 (SQL 3625): salaries at Kinetic. On a local copy with every migration; nothing is kept. Made-up people and pay.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/hr/kl-salary-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare
  rks uuid := (select id from tenants where company_kind = 'rks'); kin uuid := (select id from tenants where company_kind = 'kinetic'); fdx uuid := (select id from tenants where company_kind = 'fedrex');
  sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; dha uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  old uuid; p uuid; r uuid; r2 uuid; l record; n int; g numeric; t text; rks_before text; m text := '2026-11';
begin
  select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) into rks_before from _mis_salaries(rks, '2026-01-01') x;
  update kl_settings set value = 'true' where tenant_id = kin and key = 'salary';
  -- an Admin: two people, pay, attendance, an advance, the month
  perform pg_temp.be(sid, kin);
  insert into employees (id, tenant_id, code, name, status, data) values ('t-a', kin, 'EMP-T1', 'Sample One', 'Active', '{"platformRole":"none"}'), ('t-b', kin, 'EMP-T2', 'Sample Two', 'Active', '{"platformRole":"none"}');
  insert into rks_people_pay (employee_id, tenant_id, monthly_inr) values ('t-a', kin, 30000), ('t-b', kin, 60000);
  insert into rks_salary_advances (tenant_id, employee_id, amount_inr, given_on) values (kin, 't-a', 5000, '2026-11-10');
  perform rks_attendance_set('t-b', array['2026-11-03', '2026-11-04']::date[], 'absent'); perform rks_attendance_set('t-b', array['2026-11-05']::date[], 'half');
  insert into rks_salary_runs (tenant_id, month) values (kin, m) returning id into r;
  if rks_salary_refresh(r) <> 2 then raise exception 'two people should be in the run'; end if;
  select * into l from rks_salary_lines where run_id = r and employee_id = 't-a'; if l.net_inr <> 25000 then raise exception 'net of A: %', l.net_inr; end if;
  select * into l from rks_salary_lines where run_id = r and employee_id = 't-b'; if l.leave_deduct_inr <> 5000 or l.net_inr <> 55000 then raise exception 'net of B: % %', l.leave_deduct_inr, l.net_inr; end if;
  update rks_salary_lines set paid_at = now(), paid_by = sid, paid_via = 'hand' where run_id = r; get diagnostics n = row_count; if n <> 2 then raise exception 'mark paid'; end if;
  -- the same person in the other company sees none of it
  perform pg_temp.be(sid, rks); select count(*) into n from rks_salary_runs where id = r; if n > 0 then raise exception 'a Kinetic run shows at RKS'; end if;
  select count(*) into n from rks_people_pay where employee_id in ('t-a', 't-b'); if n > 0 then raise exception 'Kinetic pay shows at RKS'; end if;
  perform set_config('role', 'postgres', true);
  -- MIS: one source, one total; RKS as before
  insert into payroll_runs (id, tenant_id, month, status, data) values ('t-old', kin, m, 'Paid', '{"grossInr":999,"employees":1}');
  select count(*), max(inr) into n, g from _mis_salaries(kin, '2026-11-01') where _mis_salaries.m = '2026-11-01'; if n <> 1 or g <> 85000 then raise exception 'MIS total % %', n, g; end if;
  if rks_before is distinct from (select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from _mis_salaries(rks, '2026-01-01') x) then raise exception 'RKS total changed'; end if;
  raise notice 'ok admin, month, MIS';
  -- staff, the holder of the old HR boxes, and a person given the RKS HR boxes: nothing
  select x.user_id into strict old from access_grants x where x.tenant_id = kin and x.key = 'hr.payroll.use' order by 1 limit 1;
  set local session_replication_role = replica; update profiles set status = 'Active' where id = old; set local session_replication_role = origin;
  insert into access_grants (tenant_id, user_id, key, granted_by) values (kin, chi, 'hr.rks.view', 'test'), (kin, chi, 'hr.rks.use', 'test') on conflict do nothing;
  foreach p in array array[chi, sud, dha, old] loop
    perform pg_temp.be(p, kin);
    if rks_salary_ok(kin) then raise exception '% may see salaries', p; end if;
    foreach t in array array['rks_salary_runs', 'rks_salary_lines', 'rks_people_pay', 'rks_salary_advances', 'rks_attendance', 'rks_agreements', 'rks_people_docs'] loop
      execute format('select count(*) from public.%I', t) into n; if n > 0 then raise exception '% reads %', p, t; end if; end loop;
    if pg_temp.err(format('select public.rks_salary_refresh(%L)', r)) is null or pg_temp.err('select * from public.rks_hr_people()') is null or pg_temp.err(format('select public.rks_salary_bank_links(%L)', r)) is null
       or pg_temp.err('select public.rks_attendance_set(''t-a'', array[''2026-11-06'']::date[], ''absent'')') is null
       or pg_temp.err(format('insert into public.rks_people_pay (employee_id, tenant_id, monthly_inr) values (''t-c'', %L, 1)', kin)) is null then raise exception '% got through', p; end if;
    if pg_temp.err('select * from public._mis_salaries(public.auth_tenant_id(), ''2026-01-01'')') is null then raise exception '% reads the salary total', p; end if;
  end loop;
  -- Chitra keeps her HR right at RKS; Fedrex has none of it; switched off, the old answer is back
  perform pg_temp.be(chi, rks); if not rks_salary_ok(rks) then raise exception 'Chitra lost HR at RKS'; end if;
  perform set_config('role', 'postgres', true); if feature_on(fdx, 'salary') then raise exception 'Fedrex'; end if;
  update kl_settings set value = 'false' where tenant_id = kin and key = 'salary';
  perform pg_temp.be(sid, kin); if rks_salary_ok(kin) then raise exception 'the switch does not close it'; end if;
  perform set_config('role', 'postgres', true); select max(inr) into g from _mis_salaries(kin, '2026-11-01') where _mis_salaries.m = '2026-11-01'; if g <> 999 then raise exception 'old register: %', g; end if;
  raise notice 'ok refused, other companies, switch';
end $$;
rollback;
