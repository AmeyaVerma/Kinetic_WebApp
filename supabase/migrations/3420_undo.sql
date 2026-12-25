-- Undo 3420
drop function if exists public._rks_check_facts(uuid, date, text);
drop function if exists public._rks_chk_bookings(uuid, date), public._rks_chk_containers(uuid, date), public._rks_chk_accounts(uuid, date), public._rks_chk_admin(uuid, date), public._rks_chk_customers(uuid, date);
drop function if exists public._rks_chk_open(uuid, date), public._rks_line_invoice_missing(uuid), public._rks_chk_money(numeric, text);
-- the two small tables stay (nothing is deleted); without their functions they do nothing
