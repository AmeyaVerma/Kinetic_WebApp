-- (applied after 0169, which also had its kyc_submit changed once: submitting no longer edits the person's own profile status, because only an Admin may change a status)
-- A person who is Pending KYC, Rejected or Suspended has no tenant through auth_tenant_id() (that is what refuses them everywhere else).
-- The KYC functions and the person's own KYC rows therefore find their company from the membership, not from the active status.
create or replace function public.kyc_tenant() returns uuid language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select p.active_tenant_id from public.profiles p where p.id = auth.uid() and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = p.active_tenant_id)),
    (select m.tenant_id from public.memberships m where m.user_id = auth.uid() order by m.created_at limit 1),
    (select p.tenant_id from public.profiles p where p.id = auth.uid()))
$$;
revoke all on function public.kyc_tenant() from public, anon;
grant execute on function public.kyc_tenant() to authenticated;
-- policies and the three KYC functions (kyc_save_details, kyc_add_file, kyc_submit) were replaced to use kyc_tenant(); see the applied migration "rks_phase2_kyc_tenant_for_pending_users".
drop policy if exists "kyc read own or admin" on public.employee_kyc;
create policy "kyc read own or admin" on public.employee_kyc for select using (user_id = auth.uid() or (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin'));
drop policy if exists "kyc files read own or admin" on public.employee_kyc_files;
create policy "kyc files read own or admin" on public.employee_kyc_files for select using (user_id = auth.uid() or (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin'));
drop policy if exists "kyc files upload own" on storage.objects;
create policy "kyc files upload own" on storage.objects for insert
  with check (bucket_id = 'kyc-files' and (storage.foldername(name))[1] = (select public.kyc_tenant())::text and (storage.foldername(name))[2] = auth.uid()::text);
