-- 3322 (RKS audit F60, F157, F122). Closing.
--  F60: a closed booking (Close booking sets closed_at) is finished in every duplicate check, so its container, HBL, MBL, line and agent booking numbers can be
--       used on a new booking. The checks looked only at the old "Close shipment" step.
--  F122: closing on RKS also looks at the open proformas (the tax invoice is made only once the proforma is paid) and takes credit notes off. A freight or local
--       invoice that was never made, or a DO not marked released, no longer passes silently: an Admin closes such a booking with a note.
--  F157: a finished RKS booking closes by itself: freight and local invoices made, every invoice paid, DO released and every empty back (import), or sailed
--       (export), and not on hold. History keeps the line; an Admin opens it again as before, and a booking opened again is never closed by itself.
--       It waits until every tax invoice is linked to Zoho: only an Admin can touch the invoices of a closed booking, so Accounts would be shut out of that last job.
--       rks_booking_upkeep() does it; 3327 runs it every 30 minutes.
--  A voyage's new dates no longer go to its closed bookings: one closed booking on the vessel refused the whole change for staff.
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public._ongoing(uuid)', $a$and not coalesce(f.lc_closed, false) and$a$, $b$and not coalesce(f.lc_closed, false) and f.closed_at is null and$b$],
    array['public.guard_bl_no_dup()', $a$or new.deleted_at is not null or coalesce(new.lc_closed, false)$a$, $b$or new.deleted_at is not null or new.closed_at is not null or coalesce(new.lc_closed, false)$b$],
    array['public.guard_bl_no_dup()', $a$coalesce(f.hbl_no, ''), '\s', '', 'g')) = h$a$, $b$coalesce(f.hbl_no, ''), '\s', '', 'g')) = h and f.closed_at is null$b$],
    array['public.guard_bl_no_dup()', $a$coalesce(f.mbl_no, ''), '\s', '', 'g')) = m$a$, $b$coalesce(f.mbl_no, ''), '\s', '', 'g')) = m and f.closed_at is null$b$],
    array['public.guard_booking_no_dup()', $a$and new.deleted_at is null and not coalesce(new.lc_closed, false)$a$, $b$and new.deleted_at is null and new.closed_at is null and not coalesce(new.lc_closed, false)$b$],
    array['public.guard_ff_container()', $a$and s.deleted_at is null and coalesce(s.lc_closed, false) = false$a$, $b$and s.deleted_at is null and s.closed_at is null and coalesce(s.lc_closed, false) = false$b$],
    array['public.ff_duplicate_ref(text,text,uuid)', $a$and s.deleted_at is null and s.id is distinct from p_exclude$a$, $b$and s.deleted_at is null and s.closed_at is null and s.id is distinct from p_exclude$b$],
    array['public.rks_close_blockers(uuid)', $a$i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Cancelled'
     and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0);$a$, $b$i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Cancelled'
     and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) + case when i.doc_kind = 'Tax Invoice' and public.is_rks_tenant(i.tenant_id) then least(public._note_adjust(i.id), 0) else 0 end > 0); -- 3322
  if v_unpaid is null and public.is_rks_tenant(s.tenant_id) then -- 3322: a proforma is money the customer still owes
    select string_agg(coalesce(i.erp_ref, i.invoice_no, 'a proforma'), ', ' order by i.created_at) into v_unpaid from public.invoices i
     where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null and i.made_in_erp and i.doc_kind = 'Proforma' and coalesce(i.status, '') not in ('Cancelled', 'Void');
  end if;$b$],
    array['public.voyage_dates_to_bookings()', $a$and deleted_at is null and not coalesce(lc_closed, false)$a$, $b$and deleted_at is null and not coalesce(lc_closed, false) and not public.ff_booking_locked(id)$b$],
    array['public.request_booking_close(uuid,text)', $a$  select name into v_me from public.profiles where id = auth.uid();$a$, $b$  if public.is_rks_tenant(s.tenant_id) and length(trim(coalesce(p_note, ''))) < 3 then -- 3322
    b := public._rks_close_notes(p_ff);
    if array_length(b, 1) > 0 then raise exception 'Before closing: %. Write a note to close it anyway.', array_to_string(b, '; ') using errcode = 'restrict_violation'; end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3322: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- what an Admin may pass with a note when closing, and what keeps a booking from closing by itself
create or replace function public._rks_close_notes(p_ff uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select array_remove(array[
    case when 'freight' = any (m.k) then 'the freight invoice was never made' end,
    case when 'local' = any (m.k) then 'the local invoice was never made' end,
    case when s.booking_type = 'Import' and public._ff_tick_date(s.id, 'imp_do_release_cha') is null
          and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id where t.ff_shipment_id = s.id and st.code = 'imp_do_release_cha' and t.unticked_at is null) then 'the DO is not marked released to the CHA' end,
    case when exists (select 1 from public._rks_do_credits_waiting(s.id)) then 'a credit note waits for an Admin''s yes' end], null)
  from public.ff_shipments s cross join lateral (select public._rks_sales_missing(s.id) k) m where s.id = p_ff
$$;
revoke all on function public._rks_close_notes(uuid) from public, anon, authenticated;

create or replace function public.rks_auto_close() returns integer language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in select s.id, s.ref, s.tenant_id from public.ff_shipments s
            where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and s.closed_at is null and s.parent_id is null and not coalesce(s.is_test, false) and not coalesce(s.on_hold, false)
              and coalesce(s.workflow_status, '') <> 'Cancelled' and s.booking_type in ('Import', 'Export')
              and (s.booking_type = 'Import' or public._ff_tick_date(s.id, 'exp_sailed') is not null or least(s.dsr_on_board, public.rks_ist_date(coalesce(s.pol_etd, s.etd))) < v_today) loop
    begin
      continue when cardinality(public.rks_close_blockers(r.id)) > 0 or cardinality(public._rks_close_notes(r.id)) > 0
        or exists (select 1 from public.invoices i where i.ff_shipment_id = r.id and i.made_in_erp and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null
                     and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.zoho_invoice_id is null); -- Accounts still has to link it
      perform set_config('app.booking_close', '1', true);
      update public.ff_shipments set closed_at = now(), closed_by = 'the ERP (finished)', reopen_until = null where id = r.id;
      perform set_config('app.booking_close', '', true);
      insert into public.audit_log (tenant_id, table_name, record_id, action, new_data)
      values (r.tenant_id, 'ff_shipments', r.id, 'BOOKING_CLOSED', jsonb_build_object('by', 'the ERP', 'note', 'Finished: every invoice is paid and nothing is left to do'));
      n := n + 1;
    exception when others then
      perform set_config('app.booking_close', '', true);
      raise warning 'rks_auto_close %: %', r.ref, sqlerrm; -- one booking never stops the rest
    end;
  end loop;
  return n;
end $$;
revoke all on function public.rks_auto_close() from public, anon, authenticated;
