-- Undo 3440. The rules stay in the list, switched off; nothing is deleted.
update public.rks_check_rules set active = false where reports = '{morning}';
drop function if exists public._rks_mng_containers(uuid, date), public._rks_mng_documents(uuid, date), public._rks_mng_voyages(uuid, date), public._rks_mng_accounts(uuid, date), public._rks_mng_admin(uuid, date);
drop function if exists public._rks_mng_bookings(uuid, date), public._rks_mng_steps(uuid), public._rks_mng_day(date, date), public._rks_mng_and(text[]), public._rks_mng_n(bigint, text);
