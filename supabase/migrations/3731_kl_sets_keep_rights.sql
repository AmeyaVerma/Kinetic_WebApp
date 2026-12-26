-- A second run stops here and changes nothing; 3731_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3731 and signature = '(done)') then raise exception '3731 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3731 (joining round two): the ready-made sets Documents and Accounts of Kinetic also hold the five boxes "remove or archive an entry" of the masters that Chitra and
-- Sudarshan have on record, so "Reset to it" takes nothing off a person unasked. These boxes are Admin only since 3331 and stay so: a set never opens them for staff.
do $set$ declare n int; k text[] := array['master.agents.remove.use', 'master.cfs.remove.use', 'master.empty_yards.remove.use', 'master.parties.remove.use', 'master.vendors.remove.use']; begin
  if (select count(*) from public.access_catalogue c where c.key = any (k) and not c.retired) <> 5 then raise exception '3731: the five boxes are not as expected'; end if;
  update public.access_sets set keys = keys || k where company_kind = 'kinetic' and name in ('Documents', 'Accounts') and not keys && k; get diagnostics n = row_count;
  if n <> 2 then raise exception '3731: the two sets are not as expected'; end if;
end $set$;

insert into public._functions_before (migration, signature, body) values (3731, '(done)', 'select 1');
