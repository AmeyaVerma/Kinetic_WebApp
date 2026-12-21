-- 2610: company walls. One database, three companies (RKS, Fedrex, Kinetic). Each gap below gets its own section,
-- so a section can be dropped on its own. Policies added here are RESTRICTIVE: they only ever narrow what a login
-- can see or change, never widen it. Service-key jobs and owner-run functions are not affected by them.
-- Gap 1 (one login OTP switch for all three) is left as it is: Siddharth chose to keep it shared (Dec 21).
-- Gap 9 (quotation expiry runs for all companies) is left as it is: same date rule for every company, each quote
-- is only ever compared with its own date. Not run on live. Undo: 2610_undo.sql. Check: 2610_proof.sql.

begin;

create table if not exists public._walls_2610_backup (fn text primary key, def text not null, saved_at timestamptz not null default now());
revoke all on public._walls_2610_backup from public, anon, authenticated;
alter table public._walls_2610_backup enable row level security;

-- Gap 2. Portal logins: an Admin only manages their own company's customer and agent portal logins.
drop policy if exists wall_2610_company on public.portal_accounts;
create policy wall_2610_company on public.portal_accounts as restrictive for all
  using (tenant_id = (select public.auth_tenant_id()) or user_id = (select auth.uid()))
  with check (tenant_id = (select public.auth_tenant_id()));

-- Gaps 3 and 4. Functions that skip the walls (they run as owner): booking requests and Add vendor.
do $$
declare
  f text; v_old text; v_new text;
  fns text[] := array['public.approve_booking_request(uuid,text)', 'public.reject_booking_request(uuid,text,text)', 'public.add_vendor(text,text)'];
begin
  foreach f in array fns loop
    v_old := pg_get_functiondef(f::regprocedure);
    insert into public._walls_2610_backup (fn, def) values (f, v_old) on conflict (fn) do nothing;
    v_new := v_old;
    if f like 'public.approve_booking_request%' then
      -- Another company's request reads as not found.
      v_new := replace(v_new, 'from public.booking_requests where id = p_request for update;',
                              'from public.booking_requests where id = p_request and tenant_id = public.auth_tenant_id() for update;');
    elsif f like 'public.reject_booking_request%' then
      v_new := replace(v_new, E'   where id = p_request\n     and status in',
                              E'   where id = p_request and tenant_id = public.auth_tenant_id()\n     and status in');
    else
      -- Match a vendor name only inside the company, and file a new vendor under the company of the person adding it
      -- (it used to fall to the default company).
      v_new := replace(v_new, E'  where lower(regexp_replace(trim(v.name), ''\\s+'', '' '', ''g'')) = v_norm;',
                              E'  where lower(regexp_replace(trim(v.name), ''\\s+'', '' '', ''g'')) = v_norm\n    and v.tenant_id = public.auth_tenant_id();');
      v_new := replace(v_new, E'  insert into public.vendors (name, roles)\n  values (regexp_replace',
                              E'  insert into public.vendors (tenant_id, name, roles)\n  values (public.auth_tenant_id(), regexp_replace');
      if v_new not like '%v.tenant_id = public.auth_tenant_id()%' or v_new not like '%insert into public.vendors (tenant_id, name, roles)%' then
        raise exception '2610: add_vendor did not match the expected text, nothing changed';
      end if;
    end if;
    if v_new = v_old then raise exception '2610: % did not match the expected text, nothing changed', f; end if;
    execute v_new;
  end loop;
end $$;

-- Gap 5. Monthly export files sit in a folder named for the company; an Admin opens only their own company's folder.
drop policy if exists wall_2610_monthly_exports on storage.objects;
create policy wall_2610_monthly_exports on storage.objects as restrictive for all
  using (bucket_id <> 'monthly-exports' or (storage.foldername(name))[1] = (select public.auth_tenant_id())::text)
  with check (bucket_id <> 'monthly-exports' or (storage.foldername(name))[1] = (select public.auth_tenant_id())::text);

-- Gap 6. Branches, contacts and documents of agents, depots, CFS and surveyors follow their parent's company.
do $$
declare r record;
begin
  for r in select * from (values
      ('agent_branches', 'agents', 'agent_id'), ('agent_contacts', 'agents', 'agent_id'), ('agent_documents', 'agents', 'agent_id'),
      ('empty_depot_branches', 'empty_depots', 'depot_id'), ('empty_depot_contacts', 'empty_depots', 'depot_id'), ('empty_depot_documents', 'empty_depots', 'depot_id'),
      ('cfs_branches', 'cfs', 'cfs_id'), ('cfs_contacts', 'cfs', 'cfs_id'), ('cfs_documents', 'cfs', 'cfs_id'),
      ('surveyor_branches', 'surveyors', 'surveyor_id'), ('surveyor_contacts', 'surveyors', 'surveyor_id'), ('surveyor_documents', 'surveyors', 'surveyor_id')
    ) v(child, parent, fk)
  loop
    execute format('drop policy if exists wall_2610_company on public.%I', r.child);
    execute format($p$create policy wall_2610_company on public.%1$I as restrictive for all
      using (exists (select 1 from public.%2$I p where p.id = %1$I.%3$I and p.tenant_id = (select public.auth_tenant_id())))
      with check (exists (select 1 from public.%2$I p where p.id = %1$I.%3$I and p.tenant_id = (select public.auth_tenant_id())))$p$,
      r.child, r.parent, r.fk);
  end loop;
end $$;

-- Gap 7. BL container lines follow their BL's company.
drop policy if exists wall_2610_company on public.bl_containers;
create policy wall_2610_company on public.bl_containers as restrictive for all
  using (exists (select 1 from public.bls b where b.id = bl_containers.bl_id and b.tenant_id = (select public.auth_tenant_id())))
  with check (exists (select 1 from public.bls b where b.id = bl_containers.bl_id and b.tenant_id = (select public.auth_tenant_id())));

-- Gap 8. Company masters: each company reads only its own vessels, voyages, depots, CFS, surveyors and CHAs.
-- (RKS and Kinetic were already walled on all but CHAs; this closes CHAs and a login that belongs to Fedrex and
-- another company.) Ports, terminals, ICDs, package and container types, currencies and units stay shared.
do $$
declare t text;
begin
  foreach t in array array['vessels', 'vessel_voyages', 'empty_depots', 'cfs', 'surveyors', 'chas'] loop
    execute format('drop policy if exists wall_2610_company_read on public.%I', t);
    execute format('create policy wall_2610_company_read on public.%I as restrictive for select using (tenant_id = (select public.auth_tenant_id()))', t);
  end loop;
end $$;

commit;
