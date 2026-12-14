-- 1017 RKS data: close five bookings Ameya named on 14 Dec ("RKSF2627000001, RKSF2627000004, RKSF2627000005, RKSF2627000006,
-- RKSF2627000003. Close this bookings, only admin can still edit closed bookings").
--
-- These bookings were made on 7 Dec and their lifecycle is not finished (19 to 27 steps still open, "Close shipment" not ticked), so
-- the normal Close booking button refuses them. This file closes them the way an Admin's close does (closed_at, closed_by, the
-- BOOKING_CLOSED audit entry), without ticking the open steps, so the history still shows which steps were never done.
-- None of them has a Tax Invoice or Debit Note. RKSF2627000001 has one draft proforma (PF2627-0004); it stays a draft and, like the
-- rest of the booking, only an Admin can change it now (1016).
-- RKS only, by booking number; a booking that is already closed is left as it is. Nothing here runs on live until Ameya says so.

do $$
declare r record; v_n int := 0;
begin
  for r in
    select s.id, s.ref, s.tenant_id from public.ff_shipments s join public.tenants t on t.id = s.tenant_id
     where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and s.closed_at is null
       and s.ref in ('RKSF2627000001', 'RKSF2627000003', 'RKSF2627000004', 'RKSF2627000005', 'RKSF2627000006')
  loop
    perform set_config('app.booking_close', '1', true);
    update public.ff_shipments set closed_at = now(), closed_by = 'Ameya (Admin)', reopen_until = null where id = r.id;
    perform set_config('app.booking_close', '', true);
    -- the same BOOKING_CLOSED history row an Admin's close writes; written directly because this runs with no signed-in user
    insert into public.audit_log (tenant_id, table_name, record_id, action, actor_role, new_data)
    values (r.tenant_id, 'ff_shipments', r.id, 'BOOKING_CLOSED', 'admin',
            jsonb_build_object('by', 'Ameya (Admin)', 'note', 'Closed on Ameya''s request, 14 Dec. Lifecycle steps left as they were.'));
    v_n := v_n + 1;
  end loop;
  raise notice 'Closed % booking(s).', v_n;
end $$;
