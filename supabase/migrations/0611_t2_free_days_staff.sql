-- T2 (Operations lists): the free-days board for staff, without money.
-- rks_detention_tracker returns the expected detention amount and its currency, so staff screens must not call it.
-- This returns the same rows with no money column, plus the CFS of the booking. Safe to run twice.
create or replace function public.rks_free_days_staff(p_include_test boolean default false) returns table (
  ff_id uuid, ref text, customer text, line_name text, container_no text, size_type text, cfs_name text,
  discharged_on date, returned_on date, free_days integer, free_ends_on date,
  days_used integer, days_left integer, over_days integer, risk text, risk_rank integer)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.can_read_ff() or not public.is_rks_tenant(public.auth_tenant_id()) then return; end if;
  return query
    select r.ff_id, r.ref, r.customer, r.line_name, r.container_no, r.size_type, s.cfs_name,
           r.discharged_on, r.returned_on, r.free_days, r.free_ends_on, r.days_used, r.days_left, r.over_days, r.risk, r.risk_rank
      from public._detention_rows(public.auth_tenant_id(), p_include_test) r
      left join public.ff_shipments s on s.id = r.ff_id
     order by r.risk_rank, r.days_left nulls last, r.over_days desc, r.ref, r.container_no;
end $$;
revoke all on function public.rks_free_days_staff(boolean) from public, anon;
grant execute on function public.rks_free_days_staff(boolean) to authenticated;
