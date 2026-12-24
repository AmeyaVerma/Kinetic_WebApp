-- Undo 3322
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.voyage_dates_to_bookings()', $b$and deleted_at is null and not coalesce(lc_closed, false) and not public.ff_booking_locked(id)$b$, $a$and deleted_at is null and not coalesce(lc_closed, false)$a$],
    array['public.request_booking_close(uuid,text)', $b$  if public.is_rks_tenant(s.tenant_id) and length(trim(coalesce(p_note, ''))) < 3 then -- 3322
    b := public._rks_close_notes(p_ff);
    if array_length(b, 1) > 0 then raise exception 'Before closing: %. Write a note to close it anyway.', array_to_string(b, '; ') using errcode = 'restrict_violation'; end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();$b$, $a$  select name into v_me from public.profiles where id = auth.uid();$a$],
    array['public.rks_close_blockers(uuid)', $b$i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Cancelled'
     and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) + case when i.doc_kind = 'Tax Invoice' and public.is_rks_tenant(i.tenant_id) then least(public._note_adjust(i.id), 0) else 0 end > 0); -- 3322
  if v_unpaid is null and public.is_rks_tenant(s.tenant_id) then -- 3322: a proforma is money the customer still owes
    select string_agg(coalesce(i.erp_ref, i.invoice_no, 'a proforma'), ', ' order by i.created_at) into v_unpaid from public.invoices i
     where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null and i.made_in_erp and i.doc_kind = 'Proforma' and coalesce(i.status, '') not in ('Cancelled', 'Void');
  end if;$b$, $a$i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Cancelled'
     and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0);$a$],
    array['public.ff_duplicate_ref(text,text,uuid)', $b$and s.deleted_at is null and s.closed_at is null and s.id is distinct from p_exclude$b$, $a$and s.deleted_at is null and s.id is distinct from p_exclude$a$],
    array['public.guard_ff_container()', $b$and s.deleted_at is null and s.closed_at is null and coalesce(s.lc_closed, false) = false$b$, $a$and s.deleted_at is null and coalesce(s.lc_closed, false) = false$a$],
    array['public.guard_booking_no_dup()', $b$and new.deleted_at is null and new.closed_at is null and not coalesce(new.lc_closed, false)$b$, $a$and new.deleted_at is null and not coalesce(new.lc_closed, false)$a$],
    array['public.guard_bl_no_dup()', $b$coalesce(f.mbl_no, ''), '\s', '', 'g')) = m and f.closed_at is null$b$, $a$coalesce(f.mbl_no, ''), '\s', '', 'g')) = m$a$],
    array['public.guard_bl_no_dup()', $b$coalesce(f.hbl_no, ''), '\s', '', 'g')) = h and f.closed_at is null$b$, $a$coalesce(f.hbl_no, ''), '\s', '', 'g')) = h$a$],
    array['public.guard_bl_no_dup()', $b$or new.deleted_at is not null or new.closed_at is not null or coalesce(new.lc_closed, false)$b$, $a$or new.deleted_at is not null or coalesce(new.lc_closed, false)$a$],
    array['public._ongoing(uuid)', $b$and not coalesce(f.lc_closed, false) and f.closed_at is null and$b$, $a$and not coalesce(f.lc_closed, false) and$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3322: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
drop function if exists public.rks_auto_close();
drop function if exists public._rks_close_notes(uuid);
-- bookings closed by the ERP stay closed; an Admin opens one again on its page
