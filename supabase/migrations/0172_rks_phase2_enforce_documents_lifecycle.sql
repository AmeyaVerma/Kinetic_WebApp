-- Documents and Lifecycle follow the Bookings default (whoever works a booking works its documents and lifecycle) until an Admin unticks them.
create or replace function public.tab_default(p_role text, p_tab text) returns boolean language sql immutable as $$
  select case p_role
    when 'admin' then true
    when 'management' then true
    when 'ops' then p_tab in ('freight', 'tracker', 'documents', 'lifecycle')
    when 'finance' then p_tab in ('freight', 'accounts', 'documents', 'lifecycle')
    when 'documentation' then p_tab in ('freight', 'customers', 'rks_agents', 'documents', 'lifecycle')
    else false end
$$;
drop policy if exists "rks tab documents" on public.ff_doc_files;
create policy "rks tab documents" on public.ff_doc_files as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('documents')));
drop policy if exists "rks tab lifecycle" on public.ff_lifecycle_ticks;
create policy "rks tab lifecycle" on public.ff_lifecycle_ticks as restrictive for select using (not public.is_rks_tenant(tenant_id) or (select public.has_tab('lifecycle')));
drop policy if exists "rks tab documents files" on storage.objects;
create policy "rks tab documents files" on storage.objects as restrictive for select
  using (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] in ('agents', 'soa') or not public.is_rks_tenant(auth_tenant_id()) or (select public.has_tab('documents')));
create or replace function public.can_tick_lifecycle() returns boolean language sql stable security definer set search_path to 'public' as $$ select public.has_tab('lifecycle') $$;
revoke all on function public.can_tick_lifecycle() from public, anon;
grant execute on function public.can_tick_lifecycle() to authenticated;
