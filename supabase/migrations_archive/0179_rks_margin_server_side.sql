-- Spec v3 Phase 1 follow-up (D6.5): margin and profit are kept from staff without Reports access by the SERVER, not only by the screen.
-- Profit is sell minus the vendor buy amounts. The buy amounts (ff_vendor_lines) are now readable in RKS only by Admin, Finance (vendor bills) and Operations
-- (costing), or by anyone an Admin has given the Reports tab. Everyone else gets no buy rows, so no margin can be worked out from what they can read.
-- (SOA and invoices were already Admin / Finance / Management only.)

-- Reports is a tab like the others: on by default for Admin, Finance and Management; an Admin ticks it for anyone else.
create or replace function public.tab_default(p_role text, p_tab text) returns boolean
language sql immutable as $fn$
  select case p_role
    when 'admin' then true
    when 'management' then true
    when 'ops' then p_tab in ('freight', 'tracker', 'documents', 'lifecycle')
    when 'finance' then p_tab in ('freight', 'accounts', 'documents', 'lifecycle', 'reports')
    when 'documentation' then p_tab in ('freight', 'customers', 'rks_agents', 'documents', 'lifecycle')
    else false end
$fn$;

drop policy if exists rks_vendor_lines_buy_side on public.ff_vendor_lines;
create policy rks_vendor_lines_buy_side on public.ff_vendor_lines as restrictive for select
  using (not public.is_rks_tenant(tenant_id) or public.auth_role() in ('admin', 'finance', 'ops') or public.has_tab('reports'));
