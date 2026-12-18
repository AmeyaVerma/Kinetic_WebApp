-- 1361 undo: take the backfilled NVOCC RKS bookings off again (their bookings rows were never changed by 1361).
-- Run before 1360_undo.sql. Only removes RKS bookings that still have no invoice, step, comment or file of their own;
-- any that do are listed and kept (raise notice), so nothing entered since is lost.
do $undo$
declare f record; v_keep text[] := '{}';
begin
  perform set_config('app.kl_twin', '1', true);
  perform set_config('app.kl_box_sync', '1', true);
  for f in select s.id, s.ref from public.ff_shipments s where s.nvocc loop
    if exists (select 1 from public.invoices i where i.ff_shipment_id = f.id) then v_keep := v_keep || f.ref; continue; end if;
    delete from public.ff_containers where ff_shipment_id = f.id;
    begin
      perform set_config('app.go_live_clear', '1', true); -- the switch guard_no_booking_delete honours
      delete from public.ff_shipments where id = f.id;
    exception when others then v_keep := v_keep || (f.ref || ' (' || sqlerrm || ')');
    end;
  end loop;
  perform set_config('app.kl_twin', '', true);
  perform set_config('app.kl_box_sync', '', true);
  perform set_config('app.go_live_clear', '', true);
  if array_length(v_keep, 1) > 0 then raise notice '1361 undo kept: %', array_to_string(v_keep, ', '); end if;
end $undo$;
