-- 1185: closed bookings never show in the DSR or the Customer (arrival) sheet (Ameya, 15 Dec 2026 09:49 IST:
-- "I dont want closed booking to come in dsr or arrival sheet").
-- A booking is closed when ff_shipments.closed_at is set (_close_booking). Before this, the RKS DSR (dsr_import_rows,
-- dsr_export_rows) and the arrival sheet (dsr_arrival_sheet, dsr_arrival_customers) never looked at closed_at.
-- Each function is read from live and gets one extra condition, "and s.closed_at is null", on its main WHERE line.
-- Nothing else changes. If live text differs from what this expects, the file stops and changes nothing.
-- Only the RKS DSR screen calls these (FreightPage, kind rks); Kinetic's tenant passes the same gate but has no screen on them.
-- The import DSR's "Closed" stage (empty container returned) is not a booking close and still shows until the booking is closed.

do $do$
declare
  fns text[] := array['public.dsr_import_rows()', 'public.dsr_export_rows()', 'public.dsr_arrival_sheet(text,text)', 'public.dsr_arrival_customers(text)'];
  anchors text[] := array[
    'where s.tenant_id = v_t and s.booking_type = ''Import'' and s.is_test = false and s.deleted_at is null and s.parent_id is null',
    'where s.tenant_id = v_t and s.booking_type = ''Export'' and s.is_test = false and s.deleted_at is null and s.parent_id is null',
    'where s.tenant_id = v_t and s.booking_type = p_type and s.is_test = false and s.deleted_at is null and s.parent_id is null',
    'where s.tenant_id = v_t and s.booking_type = p_type and s.is_test = false and s.deleted_at is null and s.parent_id is null'];
  d text; i int;
begin
  for i in 1 .. array_length(fns, 1) loop
    d := pg_get_functiondef(fns[i]::regprocedure);
    continue when position('s.closed_at is null' in d) > 0;   -- already done
    if (length(d) - length(replace(d, anchors[i], ''))) / length(anchors[i]) <> 1 then
      raise exception '1185 stopped: % on live is not the text this file expects. Nothing was changed.', fns[i];
    end if;
    execute replace(d, anchors[i], anchors[i] || ' and s.closed_at is null');
  end loop;
end $do$;
