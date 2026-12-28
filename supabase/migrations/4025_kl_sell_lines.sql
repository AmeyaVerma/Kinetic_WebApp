-- 4025 · Kinetic NVOCC, Costing inside Invoicing: staff read the sell lines only (Siddharth, 28 Dec: "keep the slot cost to admin only"; can staff see the sell lines in Costing? "only sell")
-- booking_charge_lines, the one read of the charge lines, showed staff nothing. Now a person of Kinetic who may see amounts (kl.amounts.view) reads the SELL lines of NVOCC bookings.
-- Buy lines, the slot cost's own among them, stay with Admins: the view gives them to nobody else, and booking_charges itself and the slot tables stay Admin only as they were.
-- RKS and Fedrex: the same as before. Undo: 4025_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4025 and signature = '(done)') then raise exception '4025 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
insert into public._functions_before (migration, signature, body) values (4025, 'view booking_charge_lines', pg_get_viewdef('public.booking_charge_lines'::regclass));
create or replace view public.booking_charge_lines with (security_barrier = true) as
  select c.id, c.tenant_id, c.booking_id, c.charge_code_id, c.charge_name, c.type, c.amount, c.currency, c.vendor_id, c.item_id
    from public.booking_charges c
   where c.tenant_id = public.auth_tenant_id()
     and (public.is_admin()
       or (c.type = 'sell' and public.auth_role() = 'finance')
       or (c.type = 'sell' and c.charge_name !~* '^\s*slot cost' and public.kl_tenant(c.tenant_id) and public.kl_sees_amounts()
           and exists (select 1 from public.bookings b where b.id = c.booking_id and b.tenant_id = c.tenant_id and b.module = 'nvocc')));
insert into public._functions_before (migration, signature, body) values (4025, '(done)', 'select 1');
notify pgrst, 'reload schema';
