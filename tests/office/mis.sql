-- The MIS report and Kinetic's Company report (SQL 3581) as the real people of a database copy; ends in a rollback
begin;
create function pg_temp.be(p_user uuid, p_t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = p_t where id = p_user;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true), set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); end $$;
create function pg_temp.no(p_sql text) returns void language plpgsql as $$ begin begin execute p_sql; exception when insufficient_privilege then return; end; raise exception 'NOT refused: %', p_sql; end $$;
do $$ declare
  rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kl uuid := '346b813c-572d-487a-ba55-e800f04753fd'; fed uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; t uuid; u uuid; j jsonb; m jsonb; a numeric; b numeric; n int; had numeric; hadn int; inv uuid; mm date := date_trunc('month', now() at time zone 'Asia/Kolkata')::date;
begin
  foreach t in array array[rks, kl] loop
    foreach u in array array['be7d3715-3883-4584-82d2-323e96d64cc8', '0137b53c-1264-43df-82ca-938a564fc977', '8b16fab2-7df4-442e-adf7-4275c75bc2cd']::uuid[] loop
      perform pg_temp.be(u, t); perform pg_temp.no('select public.mis_report_data()'); perform pg_temp.no('select public.md_company_report()'); perform pg_temp.no(format('select public._nv_report_bookings(%L)', t)); end loop;
    if t = kl then -- what the copy already has, then a proforma and a tax invoice made here, both open, and one owed by a group company
      perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true); set local session_replication_role = replica;
      select coalesce(sum(o.inr), 0), count(*) into had, hadn from public._rks_owed(kl) o where o.part <> 'group' and o.inr > 0;
      select id into inv from public.invoices where tenant_id = kl and doc_kind = 'Proforma' and deleted_at is null limit 1;
      insert into public.invoices select (jsonb_populate_record(i, jsonb_build_object('id', gen_random_uuid(), 'seq', 900000 + ascii(right(k.p, 1)), 'invoice_no', 'T-' || right(k.p, 1), 'erp_ref', 'T-' || right(k.p, 1), 'made_in_erp', true, 'doc_kind', k.k, 'status', k.s, 'party_name', k.p, 'total_inr', 100, 'grand_total', 100, 'currency', 'INR'))).* from public.invoices i cross join (values ('Proforma', 'Draft', 'Made up A'), ('Tax Invoice', 'Approved', 'Made up B'), ('Tax Invoice', 'Approved', 'RKS GLOBAL LOGISTICS')) k(k, s, p) where i.id = inv;
      -- 4032: a proforma is owed once it is approved
      insert into public.rks_invoice_approvals (tenant_id, invoice_id, doc_kind, status, fingerprint, sent_at) select kl, i.id, 'Proforma', 'Approved', public._rks_appr_fingerprint(i.id), now() from public.invoices i where i.tenant_id = kl and i.erp_ref = 'T-A';
      set local session_replication_role = origin;
    end if;
    foreach u in array array['594349ec-eea9-40e1-82c9-3cf75ec36ac2', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579']::uuid[] loop
      perform pg_temp.be(u, t); j := public.md_company_report(); m := public.mis_report_data();
      select coalesce(sum((x ->> 'inr')::numeric), 0), count(*) into a, n from jsonb_array_elements(j -> 'owed') x where x ->> 'part' <> 'group';
      select coalesce(sum(round(balance_inr)), 0) into b from public.fin_staff_ar('open', '2000-01-01', '2100-01-01') x where x.party !~* '^(kinetic|rks|fedrex)\M';
      if a <> b then raise exception 'owed: report % finance %', a, b; end if;
      if t = kl and (a - had <> 200 or n - hadn <> 2) then raise exception 'Kinetic owed % %', a, n; end if;
      if (m -> 'office' is null) or (m -> 'renewals' is null) then raise exception 'office missing'; end if;
      if t = kl and not exists (select 1 from jsonb_array_elements(j -> 'bookings') x where (x ->> 'nv')::boolean) then raise exception 'NVOCC bookings missing'; end if;
      if t = kl and j -> 'bookings' ->> 0 ~ 'buy_rate|slot' then raise exception 'cost shown'; end if;
      if t = rks and (exists (select 1 from jsonb_array_elements(j -> 'bookings') x where x ? 'nv') or exists (select 1 from jsonb_array_elements(j -> 'invoices') x where x ? 'old')) then raise exception 'RKS answer changed'; end if;
    end loop;
  end loop;
  -- staff salaries (owner, 26 Dec): the month's total for Admins only, by the month it is for; one person's pay never alone; nothing entered is no row, not zero
  perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true); set local session_replication_role = replica;
  delete from public.office_expense_bills; delete from public.office_expense_renewals; delete from public.rks_salary_runs; delete from public.payroll_runs;
  insert into public.employees (id, tenant_id, name, data) values ('t1', rks, 'Made up 1', '{}'), ('t2', rks, 'Made up 2', '{}');
  insert into public.rks_salary_runs (id, tenant_id, month) select md5('r' || g)::uuid, rks, to_char(mm - (g || ' month')::interval, 'YYYY-MM') from generate_series(0, 3) g;
  insert into public.rks_salary_lines (tenant_id, run_id, employee_id, gross_inr, leave_deduct_inr, advance_deduct_inr, net_inr) values
    (rks, md5('r1')::uuid, 't1', 1000, 100, 300, 600), (rks, md5('r1')::uuid, 't2', 500, 0, 0, 500), (rks, md5('r2')::uuid, 't1', 777, 0, 0, 777), (rks, md5('r3')::uuid, 't1', 777, 0, 0, 777);
  insert into public.office_expense_bills (tenant_id, month, name, amount) values (rks, (mm - interval '1 month')::date, 'Tea', 40), (rks, (mm - interval '2 month')::date, 'Tea', 23);
  insert into public.payroll_runs (id, tenant_id, month, status, data) values ('p1', kl, to_char(mm - interval '1 month', 'YYYY-MM'), 'Approved', '{"employees": 3, "grossInr": 900, "lopDeductionsInr": 50}'), ('p2', kl, to_char(mm - interval '2 month', 'YYYY-MM'), 'Draft', '{"employees": 3, "grossInr": 900}'),
    ('p3', kl, to_char(mm - interval '3 month', 'YYYY-MM'), 'Paid', '{"employees": 1, "grossInr": 555}');
  set local session_replication_role = origin;
  perform pg_temp.be('594349ec-eea9-40e1-82c9-3cf75ec36ac2', rks); m := public.mis_report_data();
  if m -> 'salaries' <> jsonb_build_array(jsonb_build_object('m', to_char(mm - interval '3 month', 'YYYY-MM'), 'one', true, 'inr', null), jsonb_build_object('m', to_char(mm - interval '2 month', 'YYYY-MM'), 'one', true, 'inr', 800), jsonb_build_object('m', to_char(mm - interval '1 month', 'YYYY-MM'), 'inr', 1400)) then raise exception 'RKS salaries %', m -> 'salaries'; end if;
  if ((m -> 'salaries')::text || (m -> 'office')::text) ~ '777|Made up' or jsonb_array_length(m -> 'office') <> 1 then raise exception 'one person can be read: %', m -> 'office'; end if;
  perform pg_temp.be('594349ec-eea9-40e1-82c9-3cf75ec36ac2', kl); m := public.mis_report_data();
  if m -> 'salaries' <> jsonb_build_array(jsonb_build_object('m', to_char(mm - interval '3 month', 'YYYY-MM'), 'one', true, 'inr', null), jsonb_build_object('m', to_char(mm - interval '1 month', 'YYYY-MM'), 'inr', 850)) then raise exception 'Kinetic salaries %', m -> 'salaries'; end if;
  -- the accounts person: Office expenses yes, salaries and profit no, by any door
  foreach t in array array[rks, kl] loop
    perform pg_temp.be('be7d3715-3883-4584-82d2-323e96d64cc8', t); if public.office_expenses(mm)::text ~* 'salar|margin' then raise exception 'salary in Office expenses'; end if;
    perform pg_temp.no(format('select * from public._mis_salaries(%L, %L)', t, '2000-01-01')); perform pg_temp.no('select public.mis_report_data()'); perform pg_temp.no(format('select * from public._rks_profit(%L)', t)); perform pg_temp.no(format('select * from public._rks_owed(%L)', t));
    select (select count(*) from public.rks_salary_lines) + (select count(*) from public.rks_salary_runs) + (select count(*) from public.payroll_runs) + (select count(*) from public.employee_pay) + (select count(*) from public.rks_people_pay) + (select count(*) from public.rks_salary_advances) into n; if n <> 0 then raise exception 'accounts read salary rows: %', n; end if;
  end loop;
  perform pg_temp.be('594349ec-eea9-40e1-82c9-3cf75ec36ac2', fed); perform pg_temp.no('select public.mis_report_data()');
  raise notice 'MIS: admins see it, staff and Fedrex do not, and what customers owe is the Finance figure in both companies. Salaries: one total, Admins only, never one person alone';
end $$;
rollback;
