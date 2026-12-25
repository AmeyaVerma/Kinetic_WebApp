-- Undo 1640 (run 1641_undo.sql first). Booking fields and containers the server filled stay, as with any fill: each is in bl_sync_log
-- (source 'server') with its before and after, to put back by hand if wanted.
select cron.unschedule(jobid) from cron.job where jobname = 'bl-auto-check';
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure);
  n := replace(d, '(tenant_id = public.auth_tenant_id() or public._bl_server())', 'tenant_id = public.auth_tenant_id()');
  n := replace(n, 'not (public.can(''rb.documents.check_bl.use'') or public._bl_server())', 'not public.can(''rb.documents.check_bl.use'')');
  n := replace(n, chr(10) || '  if v_me is null and public._bl_server() then v_me := ''Automatic check''; end if;', '');
  if n <> d then execute n; end if;
  d := pg_get_functiondef('public.bl_sync_apply(uuid, jsonb, text, uuid, uuid, jsonb, jsonb)'::regprocedure);
  n := replace(d, '(tenant_id = public.auth_tenant_id() or public._bl_server())', 'tenant_id = public.auth_tenant_id()');
  n := replace(n, 'not (public.can(''rb.documents.check_bl.use'') or public._bl_server())', 'not public.can(''rb.documents.check_bl.use'')');
  n := replace(n, 'not in (''auto'', ''manual'', ''backfill'', ''server'')', 'not in (''auto'', ''manual'', ''backfill'')');
  n := replace(n, chr(10) || '  if v_me is null and public._bl_server() then v_me := ''Automatic check''; end if;', '');
  if n <> d then execute n; end if;
end $$;
drop function if exists public.bl_auto_tick();
drop function if exists public.bl_auto_pending();
drop function if exists public.bl_auto_run_start(int);
drop function if exists public.bl_auto_bookings_todo(int);
drop function if exists public.bl_auto_files_todo(int, int);
drop view if exists public.bl_auto_latest_files;
drop function if exists public.bl_si_read_save(uuid, jsonb, text, int);
drop function if exists public.bl_auto_sync_apply(uuid, jsonb, uuid, uuid, jsonb, jsonb);
drop function if exists public.bl_auto_save_check(uuid, jsonb, text);
drop function if exists public._bl_server();
drop table if exists public.bl_auto_state;
drop table if exists public.bl_auto_runs;
drop table if exists public.bl_auto_reads;
drop table if exists public.bl_auto_config;
