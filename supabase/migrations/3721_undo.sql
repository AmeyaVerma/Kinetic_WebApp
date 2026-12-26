-- Undo 3721: the switch is off, and signing is the PIN again for every BL. Files already signed are kept and not given out.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
update public.kl_settings s set value = 'false'::jsonb, updated_by = 'undo 3721' from public.tenants t where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key = 'bl_auto_sign';
delete from public._functions_before where migration = 3721 and signature = '(done)';
notify pgrst, 'reload schema';
