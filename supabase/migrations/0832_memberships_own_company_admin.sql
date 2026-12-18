-- 0832 — open item from #164: an Admin could read every company's memberships.
--
-- Before: "read own memberships" let any Admin read the membership rows of all three companies, so a
-- Kinetic-only or Fedrex-only Admin saw who works at the other companies.
-- After: you read your own memberships (needed for the company switcher), plus, if you are an Admin
-- (is_admin: active profile, data-use notice accepted), the memberships of companies where YOU are an
-- Admin. An Admin of all three companies still sees all three. Writing is unchanged
-- ("admins manage memberships", current company).
-- Proof (rolled back, 12 Dec): TEST admin / TEST admin 2 (Kinetic only) 31 -> 15; TEST FX admin (Fedrex
-- only) 31 -> 9; Ameya and Siddharth 31 -> 31; Seema and Rohit 3 -> 3 (data-use notice not yet accepted).
drop policy if exists "read own memberships" on public.memberships;
create policy "read own memberships" on public.memberships for select to authenticated
  using (user_id = (select auth.uid()) or ((select public.is_admin()) and public.is_company_admin(tenant_id)));
