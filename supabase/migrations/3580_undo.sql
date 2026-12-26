/* Undo 3580. What was typed on Office expenses stays in its three tables, which nobody can open without the functions; running 3580 again shows it as before. The files stay in the office-bills bucket. */
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
select cron.unschedule('office-renewals');
drop policy if exists "office-bills read" on storage.objects;
drop policy if exists "office-bills insert" on storage.objects;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'office\_%' or p.proname = '_office_cost') loop execute 'drop function ' || f.sig; end loop;
end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '\_office\_%' loop execute 'drop function ' || f.sig; end loop;
end $$;
delete from public.access_grants where key in ('fin.office.view', 'fin.office.use');
delete from public.access_items where key in ('fin.office.view', 'fin.office.use');
delete from public.access_catalogue where key in ('fin.office.view', 'fin.office.use');
delete from public.alert_log where kind = 'office_renewal';
delete from public.notifications where type = 'renewal_due';
do $$ declare d text := pg_get_functiondef('public.kl_money_key(text)'::regprocedure); begin execute replace(d, $q$'fin.office', $q$, ''); end $$;
set local storage.allow_delete_query = 'true'; -- the file store refuses a delete by SQL without this; it holds for this file only, and only an empty bucket goes
delete from storage.buckets b where b.id = 'office-bills' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
delete from public._functions_before where migration = 3580 and signature = '(done)';
