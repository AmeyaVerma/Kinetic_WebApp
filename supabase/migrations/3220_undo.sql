-- Undo 3220: a missing TDS declaration holds the Paid status and the Tax Invoice again (1520, 1611).
create or replace function public._tds_letter_pending(p_tenant uuid, p_ff uuid, p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public._tds_job_cut(p_tenant, p_ff, p_booking) and not public._tds_letter_in(p_tenant, p_ff, p_booking)
$$;
do $u$ declare d text; begin
  d := pg_get_functiondef('public._rks_pay_missing(uuid)'::regprocedure);
  execute replace(d, '  -- 3220: the TDS declaration is optional; its note comes from _tds_not_received', '  if public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)
     or (i.ff_shipment_id is null and i.booking_id is null and i.tds_letter is null and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0)) then m := m || ''TDS declaration pending''::text; end if;');
  d := pg_get_functiondef('public.record_receipt(uuid,date,numeric,text,text,numeric,text,text,text,text)'::regprocedure);
  execute replace(d, 'v_tds > 0 and public._tds_not_received(i.id)', 'v_tds > 0 and public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)');
  d := pg_get_functiondef('public.rks_pay_gaps(boolean)'::regprocedure);
  d := replace(d, ' || case when public._tds_not_received(i.id) then array[''TDS declaration pending''] else ''{}''::text[] end as miss', ' as miss');
  execute replace(d, 'i.doc_kind = ''Tax Invoice'' and public._tds_not_received(i.id) and coalesce(i.status, '''') not in (''Cancelled'', ''Void'')) -- 3220: paid ones too, until it is in
         or (', '');
end $u$;
drop function public._tds_not_received(uuid);
