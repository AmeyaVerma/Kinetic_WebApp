/* Undo 3580. Everything typed on Office expenses is lost (the history rows in audit_log stay); files stay in the office-bills bucket until deleted from the Storage page. */
select cron.unschedule('office-renewals');
drop policy if exists "office-bills read" on storage.objects;
drop policy if exists "office-bills insert" on storage.objects;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'office\_%' or p.proname = '_office_cost') loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table public.office_expense_bills, public.office_expense_renewals, public.office_expense_items;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '\_office\_%' loop execute 'drop function ' || f.sig; end loop;
end $$;
delete from public.access_grants where key in ('fin.office.view', 'fin.office.use');
delete from public.access_items where key in ('fin.office.view', 'fin.office.use');
delete from public.access_catalogue where key in ('fin.office.view', 'fin.office.use');
delete from public.alert_log where kind = 'office_renewal';
delete from public.notifications where type = 'renewal_due';
do $$ declare d text := pg_get_functiondef('public.kl_money_key(text)'::regprocedure); begin execute replace(d, $q$'fin.office', $q$, ''); end $$;
delete from storage.buckets b where b.id = 'office-bills' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
delete from public._functions_before where migration = 3580 and signature = '(done)';
