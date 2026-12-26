-- 0284 Access A7: Masters run on can(key) (RKS). Kinetic keeps its old checks until its own switch.
-- WRITES to each master table (and its branches/contacts/documents) need that master's own "Use" key; REMOVING an entry needs its own "Remove" key; Banks, Company settings
-- and Invoice items have their own keys. Parties/vendors can also be changed through the screens that legitimately do it (Customers, Agents, a booking's quick-add), so those
-- keys are accepted for those tables only. READS of the reference lists stay as they are on purpose: bookings, invoices and pickers everywhere need the lists; the master
-- "View" keys decide what the Master Data screens and menu show. Bank accounts stay readable only through master.banks.view.
-- Apply as ONE transaction through execute_sql. Needs 0280 (acc_gate helpers).
begin;

-- Which keys cover which table. The FIRST key is the master's own "Use" key.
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
-- write: any covering key (RKS) / the old role answer (other companies)
create or replace function public.master_w(p_table text) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate_any(public.master_keys(p_table), public.can_write_masters())
$$;
-- the restrictive insert/update gate that used the Master tab: the master's own Use key
create or replace function public.master_tab(p_table text) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate((public.master_keys(p_table))[1], public.has_any_tab(array['master']))
$$;
-- the restrictive delete gate: the master's own Remove key
create or replace function public.master_rm(p_table text) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate(replace((public.master_keys(p_table))[1], '.use', '.remove.use'), public.has_any_tab(array['master']))
$$;
create or replace function public.master_rm2(p_table text) returns boolean language sql stable security definer set search_path = public as $$
  select public.acc_gate(replace((public.master_keys(p_table))[1], '.use', '.remove.use'), true)
$$;
revoke all on function public.master_keys(text), public.master_w(text), public.master_tab(text), public.master_rm(text), public.master_rm2(text) from public, anon;
grant execute on function public.master_keys(text), public.master_w(text), public.master_tab(text), public.master_rm(text), public.master_rm2(text) to authenticated;

-- Rewrite every master-table write policy in place (name, command and role stay; only the check changes)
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

-- Removing an entry needs its own Remove key (RKS); for tables that had no remove gate yet
do $$
declare t text;
begin
  foreach t in array array['parties','agents','cfs','empty_depots','lifecycle_steps','document_fees','hs_codes','surveyors','chas','master_incoterms','master_payment_terms'] loop
    execute format('drop policy if exists a7_remove_gate on public.%I', t);
    execute format('create policy a7_remove_gate on public.%I as restrictive for delete using ((select public.master_rm2(%L)))', t, t);
  end loop;
end $$;

-- Banks, Incoterms, Payment terms, Company settings, Invoice items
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

-- Functions
create or replace function public._a7_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'A7 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

-- a non-Admin change to a master that must go through approval is refused unless they hold that master's Use key
select public._a7_patch('public.route_master_change()'::regprocedure, $p$and not public.has_tab('master')$p$, $p$and not public.master_tab(tg_table_name)$p$);
select public._a7_patch('public.add_vendor(text,text)'::regprocedure,
  $p$if not public.can_write_masters() then raise exception 'You do not have permission to add a vendor'$p$,
  $p$if not public.master_w('vendors') then raise exception 'You do not have permission to add a vendor'$p$);
select public._a7_patch('public.request_identity_change(text,uuid,text,text,text)'::regprocedure,
  $p$if not public.can_write_masters() then raise exception 'You cannot request this change.'$p$,
  $p$if not public.acc_gate_any(array['master.parties.identity_change_request.use','cust.profile.use','agents.profile.use'], public.can_write_masters()) then raise exception 'You cannot request this change.'$p$);

-- Finance held "Banks: Use" only as an A1 copy of the role list; no screen let them change bank accounts and the master-change trigger refused them. Keep it that way:
-- they keep Banks: View, and an Admin can tick Use later if wanted.
delete from public.access_grants g using public.memberships m, public.tenants t
 where g.key = 'master.banks.use' and m.user_id = g.user_id and m.tenant_id = g.tenant_id and t.id = m.tenant_id and t.name ilike 'rks%' and m.role <> 'admin';

drop function public._a7_patch(regprocedure, text, text);

commit;
