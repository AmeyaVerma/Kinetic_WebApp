-- The MIS report and Kinetic's Company report (SQL 3581) as the real people of a database copy; ends in a rollback
begin;
create function pg_temp.be(p_user uuid, p_t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = p_t where id = p_user;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true), set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); end $$;
create function pg_temp.no(p_sql text) returns void language plpgsql as $$ begin begin execute p_sql; exception when insufficient_privilege then return; end; raise exception 'NOT refused: %', p_sql; end $$;
do $$ declare
  rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kl uuid := '346b813c-572d-487a-ba55-e800f04753fd'; fed uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; t uuid; u uuid; j jsonb; m jsonb; a numeric; b numeric; n int; inv uuid;
begin
  foreach t in array array[rks, kl] loop
    foreach u in array array['be7d3715-3883-4584-82d2-323e96d64cc8', '0137b53c-1264-43df-82ca-938a564fc977', '8b16fab2-7df4-442e-adf7-4275c75bc2cd']::uuid[] loop
      perform pg_temp.be(u, t); perform pg_temp.no('select public.mis_report_data()'); perform pg_temp.no('select public.md_company_report()'); perform pg_temp.no(format('select public._nv_report_bookings(%L)', t)); end loop;
    if t = kl then -- a proforma and a tax invoice made here, both open, and one owed by a group company
      perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true); set local session_replication_role = replica;
      select id into inv from public.invoices where tenant_id = kl and doc_kind = 'Proforma' and deleted_at is null limit 1;
      insert into public.invoices select (jsonb_populate_record(i, jsonb_build_object('id', gen_random_uuid(), 'seq', 900000 + ascii(right(k.p, 1)), 'invoice_no', 'T-' || right(k.p, 1), 'erp_ref', 'T-' || right(k.p, 1), 'made_in_erp', true, 'doc_kind', k.k, 'status', k.s, 'party_name', k.p, 'total_inr', 100, 'grand_total', 100, 'currency', 'INR'))).* from public.invoices i cross join (values ('Proforma', 'Draft', 'Made up A'), ('Tax Invoice', 'Approved', 'Made up B'), ('Tax Invoice', 'Approved', 'RKS GLOBAL LOGISTICS')) k(k, s, p) where i.id = inv;
      set local session_replication_role = origin;
    end if;
    foreach u in array array['594349ec-eea9-40e1-82c9-3cf75ec36ac2', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579']::uuid[] loop
      perform pg_temp.be(u, t); j := public.md_company_report(); m := public.mis_report_data();
      select coalesce(sum((x ->> 'inr')::numeric), 0), count(*) into a, n from jsonb_array_elements(j -> 'owed') x where x ->> 'part' <> 'group';
      select coalesce(sum(round(balance_inr)), 0) into b from public.fin_staff_ar('open', '2000-01-01', '2100-01-01') x where x.party !~* '^(kinetic|rks|fedrex)\M';
      if a <> b then raise exception 'owed: report % finance %', a, b; end if;
      if t = kl and (a <> 200 or n <> 2) then raise exception 'Kinetic owed % %', a, n; end if;
      if (m -> 'office' is null) or (m -> 'renewals' is null) then raise exception 'office missing'; end if;
      if t = kl and not exists (select 1 from jsonb_array_elements(j -> 'bookings') x where (x ->> 'nv')::boolean) then raise exception 'NVOCC bookings missing'; end if;
      if t = kl and j -> 'bookings' ->> 0 ~ 'buy_rate|slot' then raise exception 'cost shown'; end if;
      if t = rks and (exists (select 1 from jsonb_array_elements(j -> 'bookings') x where x ? 'nv') or exists (select 1 from jsonb_array_elements(j -> 'invoices') x where x ? 'old')) then raise exception 'RKS answer changed'; end if;
    end loop;
  end loop;
  perform pg_temp.be('594349ec-eea9-40e1-82c9-3cf75ec36ac2', fed); perform pg_temp.no('select public.mis_report_data()');
  raise notice 'MIS: admins see it, staff and Fedrex do not, and what customers owe is the Finance figure in both companies';
end $$;
rollback;
