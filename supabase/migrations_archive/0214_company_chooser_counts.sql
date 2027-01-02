-- 0214: the three live numbers on the company chooser's RKS card (U2).
-- The chooser shows before a company is open, and every table is read through the ACTIVE company, so the browser cannot count another
-- company's rows. This returns, for each RKS company the signed-in person belongs to, the same three counts the Home uses:
--   open bookings      = ff_shipments, not test, not deleted, not financially closed (kpi.homeOpen over loadHomeData's rows)
--   pending approvals  = approvals with status 'Pending' (kpi.pendingApprovals)
--   agents to settle   = _soa_settle_rows(tenant) (the Home tile's own source), Admin only; null for everyone else
-- Read-only. Members only: a person gets nothing for a company they do not belong to. Kinetic is not counted (its numbers stay dashes).
create or replace function public.company_chooser_counts()
returns table (tenant_id uuid, open_bookings integer, pending_approvals integer, agents_to_settle integer)
language plpgsql stable security definer set search_path to 'public' as $fn$
begin
  return query
  select t.id,
    (select count(*)::int from public.ff_shipments f where f.tenant_id = t.id and f.is_test = false and f.deleted_at is null and coalesce(f.lc_closed, false) = false),
    (select count(*)::int from public.approvals a where a.tenant_id = t.id and a.status = 'Pending'),
    case when m.role = 'admin' then (select count(*)::int from public._soa_settle_rows(t.id)) else null end
  from public.tenants t
  join public.memberships m on m.tenant_id = t.id and m.user_id = auth.uid()
  where t.name ilike 'rks%';
end $fn$;
revoke all on function public.company_chooser_counts() from public, anon;
grant execute on function public.company_chooser_counts() to authenticated;
