-- name: 0284_proof
begin;
create or replace function public.data_use_pending(p_uid uuid, p_version text default 'v1') returns boolean language sql stable as $$ select false $$;
update public.profiles set status = 'Active' where id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
create or replace function pg_temp.a7_gates() returns jsonb language sql as $g$ select $j$[
["master.banks.view","public.auth_role() in ('admin','finance')"],
["master.company.use","public.is_admin()"],
["master.invoice_items.use","public.is_admin()"]
]$j$::jsonb $g$;

create or replace function pg_temp.a7_snap() returns jsonb language plpgsql as $f$
declare res jsonb := '{}'::jsonb; t text; n bigint; v boolean; g record; u record; q text; st text; gn text := quote_literal(gen_random_uuid()) || '::uuid'; mode_after boolean := coalesce(current_setting('a7.after', true), '') = '1'; gates jsonb := pg_temp.a7_gates();
 tabs text[] := array['master_banks','master_incoterms','master_payment_terms','company_settings','invoice_items','parties','vendors'];
 wtabs text[] := array['parties','party_branches','party_authorized_persons','party_documents','customer_accounts','agents','agent_branches','agent_contacts','cfs','chas','surveyors','empty_depots','lifecycle_steps','document_fees','hs_codes','hs_product_pairs','vendors','lines','sea_ports','vessels','vessel_voyages','currencies','package_types','units_of_measurement','container_types','air_ports','icds','master_banks','master_incoterms','master_payment_terms','company_settings','invoice_items'];
 probes text[] := array[
  $q$select * from public.add_vendor('ZZ proof vendor','x')$q$, $q$select public.request_identity_change('party',GN,'pan','x','')$q$];
 i int;
begin
  for u in select m.user_id, p.name, m.role, m.tenant_id, (t2.name ilike 'rks%') as rks from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t2 on t2.id = m.tenant_id where m.role not in ('customer','agent') loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    foreach t in array tabs loop
      execute format('select count(*) from public.%I', t) into n;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|count|' || t, n);
    end loop;
    if u.rks then
      for g in select e.ord, e.val ->> 0 as k, e.val ->> 1 as legacy from jsonb_array_elements(gates) with ordinality e(val, ord) loop
        if mode_after then execute 'select public.can(' || quote_literal(g.k) || ')' into v;
        else execute 'select coalesce(' || g.legacy || ', false)' into v; end if;
        res := res || jsonb_build_object(u.name || '|' || u.role || '|gate|' || lpad(g.ord::text, 2, '0') || '|' || g.k, coalesce(v, false));
      end loop;
    end if;
    foreach t in array wtabs loop
      begin
        execute format('update public.%I set id = id where id = (select id from public.%I limit 1)', t, t);
        get diagnostics n = row_count;
        st := case when n > 0 then 'writes' else 'no rows' end;
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        if sqlstate <> 'P0099' then st := 'denied ' || sqlstate; end if;
      end;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|write|' || t, st);
    end loop;
    for i in 1 .. array_length(probes, 1) loop
      q := replace(probes[i], 'GN', gn);
      begin
        execute q;
        st := 'ran';
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        st := case sqlstate when 'P0099' then 'passed' when '42501' then 'denied' else 'passed gate (' || sqlstate || ')' end;
      end;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|rpc|' || lpad(i::text, 2, '0') || '|' || substr(probes[i], 8, 30), st);
    end loop;
    execute 'reset role';
  end loop;
  return res;
end $f$;
select set_config('a7.before', pg_temp.a7_snap()::text, true);




create or replace function public.master_keys(p_table text) returns text[] language sql immutable as $$
  select case
    when p_table in ('parties','party_branches','party_authorized_persons','party_documents','customer_accounts') then array['master.parties.use','master.parties.add_branch_person.use','cust.profile.use','cust.documents.use']
    when p_table in ('agents','agent_branches','agent_contacts','agent_documents') then array['master.agents.use','agents.profile.use','agents.documents.use']
    when p_table = 'vendors' then array['master.vendors.use','rb.shipment.add_master.use']
    when p_table in ('cfs','cfs_branches','cfs_contacts','cfs_documents') then array['master.cfs.use']
    when p_table in ('empty_depots','empty_depot_branches','empty_depot_contacts','empty_depot_documents') then array['master.empty_depots.use']
    when p_table in ('surveyors','surveyor_branches','surveyor_contacts','surveyor_documents') then array['master.surveyors.use']
    when p_table = 'chas' then array['master.chas.use']
    when p_table = 'document_fees' then array['master.document_fees.use']
    when p_table = 'lifecycle_steps' then array['master.lifecycle_steps.use']
    when p_table in ('hs_codes','hs_chapters','hs_headings','hs_countries','hs_country_extensions','hs_product_pairs') then array['master.hs_codes.use']
    when p_table in ('sea_ports','sea_port_terminals') then array['master.sea_ports.use']
    when p_table = 'air_ports' then array['master.air_ports.use']
    when p_table = 'icds' then array['master.icds.use']
    when p_table = 'lines' then array['master.lines.use']
    when p_table in ('vessels','vessel_voyages') then array['master.vessels.use']
    when p_table = 'currencies' then array['master.currencies.use']
    when p_table = 'package_types' then array['master.package_types.use']
    when p_table = 'units_of_measurement' then array['master.uom.use']
    when p_table = 'container_types' then array['master.containers.use']
    when p_table = 'master_incoterms' then array['master.incoterms.use']
    when p_table = 'master_payment_terms' then array['master.payment_terms.use']
    when p_table = 'master_banks' then array['master.banks.use']
    when p_table = 'company_settings' then array['master.company.use']
    when p_table = 'invoice_items' then array['master.invoice_items.use']
  end
$$;
create or replace function public.master_w(p_table text) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate_any(public.master_keys(p_table), public.can_write_masters())
$$;
create or replace function public.master_tab(p_table text) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate((public.master_keys(p_table))[1], public.has_any_tab(array['master']))
$$;
create or replace function public.master_rm(p_table text) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate(replace((public.master_keys(p_table))[1], '.use', '.remove.use'), public.has_any_tab(array['master']))
$$;
create or replace function public.master_rm2(p_table text) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate(replace((public.master_keys(p_table))[1], '.use', '.remove.use'), true)
$$;
revoke all on function public.master_keys(text), public.master_w(text), public.master_tab(text), public.master_rm(text), public.master_rm2(text) from public, anon;
grant execute on function public.master_keys(text), public.master_w(text), public.master_tab(text), public.master_rm(text), public.master_rm2(text) to authenticated;

do $$
declare r record; v_q text; v_w text; v_n int := 0;
  pat_w constant text := '( SELECT can_write_masters() AS can_write_masters)';
  pat_t constant text := '( SELECT has_any_tab(''{master}''::text[]) AS has_any_tab)';
begin
  for r in select tablename, policyname, cmd, qual, with_check from pg_policies
            where schemaname = 'public' and public.master_keys(tablename) is not null and tablename not in ('master_banks','master_incoterms','master_payment_terms','company_settings','invoice_items')
              and (coalesce(qual, '') like '%can_write_masters()%' or coalesce(with_check, '') like '%can_write_masters()%' or coalesce(qual, '') like '%{master}%' or coalesce(with_check, '') like '%{master}%') loop
    v_q := replace(replace(r.qual, pat_w, format('( SELECT public.master_w(%L) AS master_w)', r.tablename)), pat_t,
             case when r.cmd = 'DELETE' then format('( SELECT public.master_rm(%L) AS master_rm)', r.tablename) else format('( SELECT public.master_tab(%L) AS master_tab)', r.tablename) end);
    v_w := replace(replace(r.with_check, pat_w, format('( SELECT public.master_w(%L) AS master_w)', r.tablename)), pat_t, format('( SELECT public.master_tab(%L) AS master_tab)', r.tablename));
    if v_q is not distinct from r.qual and v_w is not distinct from r.with_check then raise exception 'A7: nothing replaced in policy % on %', r.policyname, r.tablename; end if;
    execute format('alter policy %I on public.%I %s %s', r.policyname, r.tablename,
      case when r.qual is not null then 'using (' || v_q || ')' else '' end,
      case when r.with_check is not null then 'with check (' || v_w || ')' else '' end);
    v_n := v_n + 1;
  end loop;
  if v_n < 40 then raise exception 'A7: only % policies rewritten, expected 40+', v_n; end if;
end $$;

do $$
declare t text;
begin
  foreach t in array array['parties','agents','cfs','empty_depots','lifecycle_steps','document_fees','hs_codes','surveyors','chas','master_incoterms','master_payment_terms'] loop
    execute format('drop policy if exists a7_remove_gate on public.%I', t);
    execute format('create policy a7_remove_gate on public.%I as restrictive for delete using ((select public.master_rm2(%L)))', t, t);
  end loop;
end $$;

drop policy if exists "read master_banks" on public.master_banks;
create policy "read master_banks" on public.master_banks for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.banks.view', (select public.auth_role()) = any (array['admin','finance']))));
drop policy if exists "write master_banks" on public.master_banks;
create policy "write master_banks" on public.master_banks for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.banks.use', (select public.auth_role()) = any (array['admin','finance']))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.banks.use', (select public.auth_role()) = any (array['admin','finance']))));
drop policy if exists "write master_incoterms" on public.master_incoterms;
create policy "write master_incoterms" on public.master_incoterms for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.incoterms.use', (select public.auth_role()) = any (array['admin','ops','finance','sales','documentation']))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.incoterms.use', (select public.auth_role()) = any (array['admin','ops','finance','sales','documentation']))));
drop policy if exists "write master_payment_terms" on public.master_payment_terms;
create policy "write master_payment_terms" on public.master_payment_terms for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.payment_terms.use', (select public.auth_role()) = any (array['admin','ops','finance','sales','documentation']))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.payment_terms.use', (select public.auth_role()) = any (array['admin','ops','finance','sales','documentation']))));
drop policy if exists "write company settings" on public.company_settings;
create policy "write company settings" on public.company_settings for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.company.use', (select public.is_admin()))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.company.use', (select public.is_admin()))));
drop policy if exists "admin writes invoice_items" on public.invoice_items;
create policy "admin writes invoice_items" on public.invoice_items for all
  using ((select public.acc_gate('master.invoice_items.use', (select public.is_admin()))))
  with check ((select public.acc_gate('master.invoice_items.use', (select public.is_admin()))));

create or replace function public._a7_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'A7 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

select public._a7_patch('public.route_master_change()'::regprocedure, $p$and not public.has_tab('master')$p$, $p$and not public.master_tab(tg_table_name)$p$);
select public._a7_patch('public.add_vendor(text,text)'::regprocedure,
  $p$if not public.can_write_masters() then raise exception 'You do not have permission to add a vendor'$p$,
  $p$if not public.master_w('vendors') then raise exception 'You do not have permission to add a vendor'$p$);
select public._a7_patch('public.request_identity_change(text,uuid,text,text,text)'::regprocedure,
  $p$if not public.can_write_masters() then raise exception 'You cannot request this change.'$p$,
  $p$if not public.acc_gate_any(array['master.parties.identity_change_request.use','cust.profile.use','agents.profile.use'], public.can_write_masters()) then raise exception 'You cannot request this change.'$p$);

delete from public.access_grants g using public.memberships m, public.tenants t
 where g.key = 'master.banks.use' and m.user_id = g.user_id and m.tenant_id = g.tenant_id and t.id = m.tenant_id and t.name ilike 'rks%' and m.role <> 'admin';

drop function public._a7_patch(regprocedure, text, text);


select set_config('a7.after', '1', true);
do $$
declare b jsonb := current_setting('a7.before')::jsonb; a jsonb := pg_temp.a7_snap(); k text; out text := ''; nd int := 0; nk int := 0;
begin
  for k in select jsonb_object_keys(b) order by 1 loop
    nk := nk + 1;
    if (b -> k) is distinct from (a -> k) then nd := nd + 1; out := out || E'\n' || format('%s: old %s / new %s', k, b ->> k, a ->> k); end if;
  end loop;
  raise exception 'ROLLBACK_RESULT: compared=% differences=% %', nk, nd, out;
end $$;
