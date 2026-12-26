-- A second run stops here and changes nothing; 3721_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3721 and signature = '(done)') then raise exception '3721 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- Our signature goes on a Kinetic House BL when an Admin approves it: switched on. RKS and Fedrex keep the PIN. BLs already issued stay as they are.
update public.kl_settings s set value = 'true'::jsonb, updated_by = 'migration 3721' from public.tenants t where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key = 'bl_auto_sign';
insert into public._functions_before (migration, signature, body) values (3721, '(done)', 'select 1');
notify pgrst, 'reload schema';
