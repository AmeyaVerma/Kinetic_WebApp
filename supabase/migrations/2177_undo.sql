-- Undo 2177: VEER A back as its own vessel with its voyage and booking.
do $$
declare v_drop constant uuid := '1820de19-0309-4396-b927-95fb7355d729';
begin
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  perform set_config('app.master_change_apply', '1', true);
  update public.vessels set merged_into = null, pending_by = (select (row_data ->> 'pending_by')::uuid from public.rks_2177_backup where kind = 'vessel' and id = v_drop) where id = v_drop;
  update public.vessel_voyages x set vessel_id = v_drop from public.rks_2177_backup b where b.kind = 'voyage' and b.id = x.id;
  update public.ff_shipments s set vessel_id = v_drop from public.rks_2177_backup b where b.kind = 'booking' and b.id = s.id;
  delete from public.vessel_merge_audit where merged_id = v_drop and reason like '%SQL 2177%';
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.master_change_apply', '', true);
end $$;
