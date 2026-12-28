-- Undo 4006: login_check as it was. FIRST switch the hook off in the dashboard (Authentication > Hooks): with the hook on and its function gone, nobody can sign in.
-- So the function stays, answering yes to everybody.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $do$
declare r record;
begin
  if not exists (select 1 from public._functions_before where migration = 4006 and signature = '(done)') then raise exception '4006 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4006 and signature <> '(done)' loop execute r.body; end loop;
end $do$;
create or replace function public.hook_access_token(event jsonb) returns jsonb language sql stable set search_path to 'public' as $$ select jsonb_build_object('claims', event -> 'claims') $$;
drop table if exists public.login_passes;
delete from public._functions_before where migration = 4006;
notify pgrst, 'reload schema';
