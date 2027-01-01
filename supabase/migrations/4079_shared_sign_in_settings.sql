-- 4079 (kr/151, siddharth, 30 Dec 2026, A3). The sign-in settings are one set for the whole app: only an Admin of RKS or Kinetic saves them. A company's own settings stay with that company.
-- After 4078. Undo: 4079_undo.sql. No change on any screen.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4079) then raise exception '4079 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4078) then raise exception 'Run 4078 first. Nothing was changed.'; end if;
end $g$;
-- a key that ends in ":<company>" belongs to that company (phone alerts, lowest margin); every other key is shared
create function public._shared_setting_ok(p_key text) returns boolean language sql stable security definer set search_path = '' as $f$
  select p_key like '%:' || public.auth_tenant_id()::text or (public.is_admin() and public.ff_rules_tenant(public.auth_tenant_id())) $f$;
revoke all on function public._shared_setting_ok(text) from public, anon, authenticated;
grant execute on function public._shared_setting_ok(text) to authenticated;
create policy "shared settings: group admins add" on public.security_settings as restrictive for insert to authenticated with check (public._shared_setting_ok(key));
create policy "shared settings: group admins change" on public.security_settings as restrictive for update to authenticated using (public._shared_setting_ok(key)) with check (public._shared_setting_ok(key));
create policy "shared settings: group admins remove" on public.security_settings as restrictive for delete to authenticated using (public._shared_setting_ok(key));
insert into public._functions_before (migration, signature, body) values (4079, '(done)', 'select 1');
notify pgrst, 'reload schema';
