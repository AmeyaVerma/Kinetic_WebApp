-- 0184 Login history: failed sign-ins for an email that has no account have no company (user_id and tenant_id are null).
-- The RKS company-only rule (0178) hid them from every RKS Admin. Spec A1 wants wrong passwords and the lock logged and visible.
drop policy if exists rks_company_only on public.login_history;
create policy rks_company_only on public.login_history as restrictive for select
  using (not public.is_rks_tenant(public.auth_tenant_id()) or tenant_id = public.auth_tenant_id() or user_id = auth.uid() or (user_id is null and tenant_id is null));
