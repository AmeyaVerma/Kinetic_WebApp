-- Undo of 4079. Nothing is kept: it holds no data.
set local lock_timeout = '5s';
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 4079) then raise exception '4079 has not been run. Nothing was changed.'; end if;
end $u$;
drop policy "shared settings: group admins add" on public.security_settings;
drop policy "shared settings: group admins change" on public.security_settings;
drop policy "shared settings: group admins remove" on public.security_settings;
drop function public._shared_setting_ok(text);
delete from public._functions_before where migration = 4079;
notify pgrst, 'reload schema';
