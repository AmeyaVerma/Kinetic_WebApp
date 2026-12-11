-- T2 (06 Free days), Ameya's yes on 11 Dec 2026: the detention tracker returns money (expected detention and currency), so only Admin and Accounts may read it.
-- Accounts = the old 'finance' role, or a Staff person holding the "Money cards on Home" tick (home.cards.money), which is the money tick Admin gives Accounts.
-- Everyone else gets no rows (the screens never call it for them; staff use rks_free_days_staff from 0611, which has no money).
-- Same columns and same company test as today (0204, switched to ff_rules_tenant by 0253). Safe to run twice.
create or replace function public.rks_detention_tracker(p_include_test boolean default false) returns table (
  ff_id uuid, ref text, customer text, line_name text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date,
  days_used integer, days_left integer, over_days integer, expected numeric, currency text, risk text, risk_rank integer)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.can_read_ff() or not public.ff_rules_tenant(public.auth_tenant_id()) then return; end if;
  if not (public.auth_role() in ('admin', 'finance') or public.can('home.cards.money')) then return; end if;
  return query select * from public._detention_rows(public.auth_tenant_id(), p_include_test) r order by r.risk_rank, r.days_left nulls last, r.over_days desc, r.ref, r.container_no;
end $$;
revoke all on function public.rks_detention_tracker(boolean) from public, anon;
grant execute on function public.rks_detention_tracker(boolean) to authenticated;
