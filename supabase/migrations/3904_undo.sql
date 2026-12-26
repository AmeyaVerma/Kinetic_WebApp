-- Undo 3904: Zoho no longer brings the bank lines of Fedrex. Lines that are here stay, with their payments.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists cfs_bank_zoho_run on public.zoho_bank_feed_runs;
drop function if exists public.cfs_bank_zoho_run();
drop function if exists public._cfs_bank_from_zoho(uuid);
drop function if exists public.cfs_bank_feed_info();
update public.zoho_bank_feed_config c set value = array_to_string(array_remove(string_to_array(replace(c.value, ' ', ''), ','), f.id::text), ',')
  from (select id from public.tenants where public.is_fedrex_tenant(id) limit 1) f where c.key = 'tenants';
delete from public._functions_before where migration = 3904;
notify pgrst, 'reload schema';
