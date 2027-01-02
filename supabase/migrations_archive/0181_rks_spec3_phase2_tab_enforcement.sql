-- Spec v3 Phase 2, first item (D6.1): every RKS tab is enforced by the SERVER. The tables behind a tab refuse a person who does not have that tab ticked,
-- including by direct request. Admin keeps everything (has_tab is always true for an Admin). Kinetic is untouched (has_tab is true outside RKS).
-- B4 department defaults are the starting ticks only; an Admin ticks per person.

-- B4 defaults. Operations: Bookings, Tracker. Finance: Bookings, Invoicing. Sales: none. Documentation: Bookings, Customers, Agents. HR: HR. Admin and Management: everything.
-- ('documents' and 'lifecycle' are parts of a booking and go with Bookings.) Reports is ticked by an Admin for anyone who needs margin and profit.
create or replace function public.tab_default(p_role text, p_tab text) returns boolean
language sql immutable as $fn$
  select case p_role
    when 'admin' then true
    when 'management' then true
    when 'ops' then p_tab in ('freight', 'tracker', 'documents', 'lifecycle')
    when 'finance' then p_tab in ('freight', 'accounts', 'documents', 'lifecycle')
    when 'documentation' then p_tab in ('freight', 'customers', 'rks_agents', 'documents', 'lifecycle')
    when 'hr' then p_tab in ('hr')
    else false end
$fn$;

-- one test: does the person have at least one of these tabs?
create or replace function public.has_any_tab(p_tabs text[]) returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  select exists (select 1 from unnest(p_tabs) t where public.has_tab(t))
$fn$;
revoke all on function public.has_any_tab(text[]) from public, anon;
grant execute on function public.has_any_tab(text[]) to authenticated;

do $do$
declare
  r record;
begin
  -- table, command, tabs that open it. (select ...) makes the test run once per query, not once per row.
  for r in select * from (values
    -- Bookings (freight), also shown in Tracker, Invoicing and an agent's page
    ('ff_shipments',   'select', array['freight','tracker','accounts','rks_agents','customers']),
    ('ff_containers',  'select', array['freight','tracker','accounts','rks_agents']),
    ('ff_legs',        'select', array['freight','tracker','accounts']),
    ('ff_rate_lines',  'select', array['freight','accounts']),
    ('ff_documents',   'select', array['freight','documents']),
    ('quotes',         'select', array['freight']),
    ('rate_cards',     'select', array['freight']),
    ('leads',          'select', array['freight','customers']),
    ('vendor_bills',   'select', array['freight','accounts']),
    -- Customers and shared parties: a booking, an invoice, a customer or an agent all need to pick a party
    ('parties',        'select', array['freight','accounts','customers','rks_agents','master']),
    -- Master Data is written only by people with the Master tab (reading lists for pickers stays open to any tab)
    ('sea_ports',      'write',  array['master']),
    ('air_ports',      'write',  array['master']),
    ('icds',           'write',  array['master']),
    ('sea_port_terminals', 'write', array['master']),
    ('vessels',        'write',  array['master']),
    ('vessel_voyages', 'write',  array['master']),
    ('lines',          'write',  array['master']),
    ('vendors',        'write',  array['master']),
    ('package_types',  'write',  array['master']),
    ('container_types','write',  array['master']),
    ('units_of_measurement', 'write', array['master']),
    ('currencies',     'write',  array['master'])
  ) as v(tbl, kind, tabs) loop
    if to_regclass('public.' || r.tbl) is null then continue; end if;
    execute format('drop policy if exists rks_tab_%s on public.%I', r.kind, r.tbl);
    if r.kind = 'select' then
      execute format('create policy rks_tab_select on public.%I as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_any_tab(%L::text[])))', r.tbl, r.tabs);
    else
      -- insert, update and delete each need their own restrictive policy
      execute format('drop policy if exists rks_tab_write_ins on public.%I', r.tbl);
      execute format('drop policy if exists rks_tab_write_upd on public.%I', r.tbl);
      execute format('drop policy if exists rks_tab_write_del on public.%I', r.tbl);
      execute format('create policy rks_tab_write_ins on public.%I as restrictive for insert with check (not public.is_rks_tenant(tenant_id) or (select public.has_any_tab(%L::text[])))', r.tbl, r.tabs);
      execute format('create policy rks_tab_write_upd on public.%I as restrictive for update using (not public.is_rks_tenant(tenant_id) or (select public.has_any_tab(%L::text[])))', r.tbl, r.tabs);
      execute format('create policy rks_tab_write_del on public.%I as restrictive for delete using (not public.is_rks_tenant(tenant_id) or (select public.has_any_tab(%L::text[])))', r.tbl, r.tabs);
    end if;
  end loop;
end $do$;
