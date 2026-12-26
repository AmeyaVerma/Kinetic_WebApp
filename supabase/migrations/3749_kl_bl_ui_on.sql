-- A second run stops here and changes nothing; 3749_undo.sql opens it again. Run as one transaction, last of 3740 to 3749.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3749 and signature = '(done)') then raise exception '3749 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- BL approvals on their own screen (3740) and the customer's SI beside the BL (3741): switched on at Kinetic. RKS and Fedrex stay as they are.
update public.kl_settings s set value = 'true'::jsonb, updated_by = 'migration 3749' from public.tenants t where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key in ('bl_approval_screen', 'bl_si_compare');
insert into public._functions_before (migration, signature, body) values (3749, '(done)', 'select 1');
notify pgrst, 'reload schema';
