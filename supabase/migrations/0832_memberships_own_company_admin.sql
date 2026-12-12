-- 0832 — open item from #164: an Admin could read every company's memberships.
--
-- Before: "read own memberships" let any Admin (Admin of the CURRENT company) read the membership
-- rows of all three companies, so an RKS-only Admin saw who works at Kinetic and Fedrex.
-- After: you read your own memberships (needed for the company switcher), plus the memberships of
-- companies where YOU are an Admin. An Admin of all three companies still sees all three; an
-- RKS-only Admin sees RKS only. Writing is unchanged ("admins manage memberships", current company).
drop policy if exists "read own memberships" on public.memberships;
create policy "read own memberships" on public.memberships for select to authenticated
  using (user_id = (select auth.uid()) or public.is_company_admin(tenant_id));
