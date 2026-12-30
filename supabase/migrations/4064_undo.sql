-- Undo of 4064. No invoice is changed: a freight certificate charge on one stays.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4064) then raise exception '4064 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4064 and signature like 'public.%' loop execute r.body; end loop;
end $u$;
drop function public.cert_charge_state(uuid, uuid, uuid, uuid), public._cert_charge_check(uuid), public._cert_owed(uuid, uuid), public._cert_charged(uuid, uuid, uuid), public._cert_made(uuid, uuid), public._is_cert_line(text);
-- the item goes if nothing uses it, otherwise it is only switched off
set local session_replication_role = replica;
update public.invoice_items set active = false where item_code = 'ITM-4064' and review_notes = 'Added by 4064, as at RKS.';
delete from public.invoice_items i where i.item_code = 'ITM-4064' and i.review_notes = 'Added by 4064, as at RKS.' and not exists (select 1 from public.invoice_lines l where l.item_id = i.id)
   and not exists (select 1 from public.booking_charges c where c.item_id = i.id) and not exists (select 1 from public.lc_charges c where c.item_id = i.id);
set local session_replication_role = origin;
delete from public._functions_before where migration = 4064;
notify pgrst, 'reload schema';
