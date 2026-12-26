-- Undo 3521: the release rules of a Kinetic NVOCC booking as they were: payment only, with the DO on the Documents tab and the Lifecycle ticks not asking for the papers. Undo 3522 first.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists a3_kl_release_ticks on public.booking_milestones;
drop trigger if exists a3_kl_release_unticks on public.booking_milestones;
drop trigger if exists ab_kl_release_ask_fixed on public.approvals;
drop trigger if exists zz_kl_bl_ticks_step on public.bls;
drop trigger if exists zz_kl_do_ticks_step on public.kl_delivery_orders;
drop trigger if exists zz_kl_do_ticks_step on public.document_versions;
drop trigger if exists kl_do_checks_audit on public.kl_do_checks;
drop trigger if exists kl_delivery_orders_audit on public.kl_delivery_orders;
drop policy if exists "agent collection files insert" on storage.objects;
drop function if exists public.kl_do_board();
drop function if exists public.kl_request_release(uuid, text, text);
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.document_release_blocked_reason(uuid)', $a$where o.booking_id = v_req.booking_id)
    and (not public._kl_is_nvocc(v_req.booking_id) or exists (select 1 from public.invoices i join public._kl_release_rows(v_req.booking_id) r on r.key = 'inv:' || i.id where i.document_request_id = v_req.id and (r.pass_bl or r.pass_do))); -- 3521: a pass covers what it names$a$, $b$where o.booking_id = v_req.booking_id);$b$],
    array['public.kl_customer_booking(uuid)', $a$then public._kl_do_problem_portal(b.id) end$a$, $b$then public.kl_do_problem(b.id) end$b$],
    array['public.kl_set_do_check(uuid,text,boolean)', $a$  if not p_done and p_check <> 'ooc' and not public.is_admin() and exists (select 1 from public.kl_delivery_orders d where d.booking_id = p_booking and d.voided_at is null) then -- 3521
    raise exception 'The DO has already gone out on this mark. Only an Admin can take it away now.' using errcode = 'insufficient_privilege';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
$a$, $b$  select name into v_me from public.profiles where id = auth.uid();
$b$],
    array['public.kl_void_do(uuid,text)', $a$do_valid_upto = null where id = r.booking_id and do_number = r.do_no;
  update public.booking_milestones set completed_at = null, completed_by = null where booking_id = r.booking_id and key = 'lc_do_released'; -- 3521: the step it ticked$a$, $b$do_valid_upto = null where id = r.booking_id and do_number = r.do_no;$b$],
    array['public.kl_issue_do(uuid,text,date,text,uuid)', $a$exists (select 1 from public._kl_release_rows(p_booking) x where x.for_do and not x.ok and x.pass_do)); -- 3521$a$, $b$exists (select 1 from public.release_overrides o where o.booking_id = p_booking));$b$],
    array['public.override_release(uuid,uuid,text)', $a$  if p_booking is not null and public._kl_is_nvocc(p_booking) then perform public.kl_release_pass(p_booking, p_reason); return; end if; -- 3521
  if (p_booking is null) = (p_ff is null) then$a$, $b$  if (p_booking is null) = (p_ff is null) then$b$],
    array['public.release_blocked_reason(uuid,uuid)', $a$  if p_booking is not null and p_ff is null and public._kl_is_nvocc(p_booking) then -- 3521: the unpaid tax invoices no Admin has passed
    return (select 'Payment is pending on ' || string_agg(coalesce(u.erp_ref, u.zoho_invoice_number, 'an invoice'), ', ' order by u.erp_ref) || '. Ask Admin: only an Admin can pass this, with a reason.' from public.unpaid_release_invoices(p_booking, null) u
             where not exists (select 1 from public._kl_release_rows(p_booking) r where r.key = 'inv:' || u.id and (r.pass_bl or r.pass_do)));
  end if;
  if exists (select 1 from public.release_overrides o where o.tenant_id$a$, $b$  if exists (select 1 from public.release_overrides o where o.tenant_id$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo 3521: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
CREATE OR REPLACE FUNCTION public.kl_bl_release_problem(p_booking uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b record; n integer; v_refs text;
begin
  select x.id, x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  if not found then return 'Booking not found.'; end if;
  if not public.kl_tenant(b.tenant_id) or coalesce(b.module, '') <> 'nvocc' then
    return public.release_blocked_reason(p_booking, null);
  end if;
  if b.tenant_id is distinct from public.auth_tenant_id() then return 'Booking not found.'; end if;
  if exists (select 1 from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id) then return null; end if;
  select count(*), string_agg(coalesce(u.erp_ref, u.zoho_invoice_number, 'invoice'), ', ') into n, v_refs
    from public.unpaid_release_invoices(p_booking, null) u;
  if n > 0 then
    return n || case when n = 1 then ' tax invoice is' else ' tax invoices are' end || ' not paid yet (' || v_refs || '). '
        || 'The Original or telex release BL goes out once paid. Only an Admin can release it earlier, with a reason.';
  end if;
  if not exists (
       select 1 from public.invoices i
        where i.booking_id = p_booking and i.tenant_id = b.tenant_id and i.type = 'AR' and i.made_in_erp and i.doc_kind = 'Tax Invoice'
          and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and i.deleted_at is null and not coalesce(i.is_test, false)) then
    return 'No tax invoice yet for the freight and local charges. Raise it and get it paid; the Original or telex release BL goes out after that. '
        || 'Only an Admin can release it earlier, with a reason.';
  end if;
  return null;
end $function$;
CREATE OR REPLACE FUNCTION public.kl_do_problem(p_booking uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b record; c record; v text; n integer;
begin
  select x.id, x.tenant_id, x.module, x.direction, x.cancelled, x.voided into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then return 'Booking not found.'; end if;
  if b.direction <> 'Import' then return 'A delivery order is for import bookings.'; end if;
  if coalesce(b.cancelled, false) or coalesce(b.voided, false) then return 'The booking is cancelled.'; end if;
  v := public.kl_bl_release_problem(p_booking);
  if v is not null then return replace(v, 'The Original or telex release BL goes out', 'The DO goes out'); end if;
  if not exists (select 1 from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id) then
    select count(*) into n from public.invoices i
     where i.booking_id = p_booking and i.tenant_id = b.tenant_id and i.type = 'AR' and i.made_in_erp and i.doc_kind = 'Proforma'
       and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid'
       and i.deleted_at is null and not coalesce(i.is_test, false);
    if n > 0 then
      return n || case when n = 1 then ' draft invoice is' else ' draft invoices are' end || ' not paid yet. The DO goes out once every invoice on the booking is paid. Only an Admin can release it earlier, with a reason.';
    end if;
  end if;
  select * into c from public.kl_do_checks where booking_id = p_booking;
  if not (c.hbl_surrendered_at is not null or exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House'
            and l.status <> 'Cancelled' and (l.status = 'Released' or l.bl_type in ('Seaway', 'Surrender', 'RFS')))) then
    return 'The HBL is not released, surrendered or seaway yet.';
  end if;
  if c.line_do_received_at is null then return 'The line''s DO has not been received yet.'; end if;
  return null;
end $function$;
CREATE OR REPLACE FUNCTION public.kl_do_payment_problem(p_booking uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b record; v text; n int; v_refs text;
begin
  select x.id, x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() then return 'Booking not found.'; end if;
  if not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then return null; end if;
  v := public.kl_bl_release_problem(p_booking);
  if v is not null then return replace(replace(v, 'The Original or telex release BL goes out', 'The DO goes out'), 'the Original or telex release BL goes out', 'the DO goes out'); end if;
  if exists (select 1 from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id) then return null; end if;
  select count(*), string_agg(coalesce(i.erp_ref, i.invoice_no, 'proforma'), ', ') into n, v_refs from public.invoices i where i.booking_id = p_booking and i.tenant_id = b.tenant_id and i.type = 'AR' and i.made_in_erp and i.doc_kind in ('Proforma', 'Debit Note')
     and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid' and i.deleted_at is null and not coalesce(i.is_test, false);
  if n > 0 then return n || case when n = 1 then ' invoice is' else ' invoices are' end || ' not paid yet (' || v_refs || '). The DO goes out once every invoice on the booking is paid. Only an Admin can release it earlier, with a reason.'; end if;
  return null;
end $function$;
CREATE OR REPLACE FUNCTION public.kl_apply_release_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.entity_type = 'do_release' and new.booking_id is not null and new.status = 'Approved'
     and old.status is distinct from 'Approved' and public.kl_tenant(new.tenant_id) then
    insert into public.release_overrides (tenant_id, booking_id, reason, approved_by)
    values (new.tenant_id, new.booking_id, coalesce(new.payload ->> 'reason', new.summary), coalesce(new.decided_by, 'Admin'));
  end if;
  return new;
end $function$;
CREATE OR REPLACE FUNCTION public.kl_request_release(p_booking uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b record; v_id uuid; v_me text;
begin
  if not (public.is_admin() or public.can('kl.do_desk.use') or public.can_write_documents()) then
    raise exception 'You do not have access to ask for a release. Ask an Admin to tick DO desk.' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for releasing before payment.'; end if;
  select x.id, x.tenant_id, x.booking_ref, x.module into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then
    raise exception 'Booking not found.';
  end if;
  if public.kl_bl_release_problem(p_booking) is null and public.kl_do_payment_problem(p_booking) is null then raise exception 'Nothing is holding the release of %.', b.booking_ref; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'do_release' and a.booking_id = p_booking and a.status = 'Pending') then
    raise exception 'A release request for % is already waiting for an Admin.', b.booking_ref;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (b.tenant_id, 'do_release', p_booking::text, p_booking, b.booking_ref,
          'Release BL and DO before payment on ' || b.booking_ref || ': ' || trim(p_reason), coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('reason', trim(p_reason), 'what', 'BL and DO'))
  returning id into v_id;
  return v_id;
end $function$;
CREATE OR REPLACE FUNCTION public.kl_do_board()
 RETURNS TABLE(booking_id uuid, booking_ref text, hbl_no text, consignee text, vessel text, eta timestamp with time zone, arrived_at date, invoice_state text, unpaid_total numeric, unpaid_currency text, free_till date, over_days integer, do_id uuid, do_no text, do_issued_at timestamp with time zone, do_valid_till date, deliver_to text, hbl_ok boolean, line_do_received boolean, ooc boolean, override_release boolean, release_pending boolean, problem text, state text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_amounts boolean := public.kl_sees_amounts(); r record; k record; v_unpaid int; v_tax int; v_pf int;
begin
  if not (public.kl_on() and public.can_read_nvocc() and (public.is_admin() or public.can('kl.do_desk.use'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  for r in
    select b.id, b.booking_ref, b.hbl_no, b.consignee, b.vessel_name, b.voyage_no, b.eta from public.bookings b
     where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and b.direction = 'Import'
       and coalesce(b.cancelled, false) = false and coalesce(b.voided, false) = false
  loop
    booking_id := r.id; booking_ref := r.booking_ref; consignee := r.consignee; eta := r.eta;
    vessel := nullif(trim(coalesce(r.vessel_name, '') || ' ' || coalesce(r.voyage_no, '')), '');
    hbl_no := coalesce((select l.bl_number from public.bls l where l.booking_id = r.id and l.role = 'House' and l.status <> 'Cancelled' order by l.created_at desc limit 1), r.hbl_no);
    select public.kl_local_date(min(e.event_at)) into arrived_at from public.container_events e
     where e.booking_id = r.id and e.event = 'discharge' and e.cancelled_at is null;
    select count(*) into v_unpaid from public.unpaid_release_invoices(r.id, null);
    select count(*) filter (where i.doc_kind = 'Tax Invoice'), count(*) filter (where i.doc_kind = 'Proforma') into v_tax, v_pf
      from public.invoices i where i.booking_id = r.id and i.type = 'AR' and coalesce(i.status, '') <> 'Cancelled';
    invoice_state := case when v_unpaid > 0 then 'Unpaid' when v_tax > 0 then 'Paid' when v_pf > 0 then 'Proforma' else 'No invoice' end;
    if v_amounts and v_unpaid > 0 then
      select sum(u.total), min(u.currency) into unpaid_total, unpaid_currency from public.unpaid_release_invoices(r.id, null) u;
    else unpaid_total := null; unpaid_currency := null; end if;
    free_till := null; over_days := 0;
    for k in select * from public.kl_box_clock(r.id) loop
      if k.first_charge_date is not null then free_till := least(coalesce(free_till, k.first_charge_date - 1), k.first_charge_date - 1); end if;
      over_days := greatest(over_days, coalesce(k.chargeable_days, 0));
    end loop;
    select d.id, d.do_no, d.issued_at, d.valid_till, d.deliver_to into do_id, do_no, do_issued_at, do_valid_till, deliver_to
      from public.kl_delivery_orders d where d.booking_id = r.id and d.voided_at is null;
    if not found then do_id := null; do_no := null; do_issued_at := null; do_valid_till := null; deliver_to := null; end if;
    hbl_ok := exists (select 1 from public.kl_do_checks c where c.booking_id = r.id and c.hbl_surrendered_at is not null)
           or exists (select 1 from public.bls l where l.booking_id = r.id and l.role = 'House' and l.status <> 'Cancelled'
                        and (l.status = 'Released' or l.bl_type in ('Seaway', 'Surrender', 'RFS')));
    line_do_received := exists (select 1 from public.kl_do_checks c where c.booking_id = r.id and c.line_do_received_at is not null);
    ooc := exists (select 1 from public.kl_do_checks c where c.booking_id = r.id and c.ooc_at is not null);
    override_release := exists (select 1 from public.release_overrides o where o.booking_id = r.id);
    release_pending := exists (select 1 from public.approvals a where a.entity_type = 'do_release' and a.booking_id = r.id and a.status = 'Pending');
    problem := public.kl_do_problem(r.id);
    state := case when do_id is not null then 'Issued'
                  when arrived_at is null and (r.eta is null or r.eta > now()) then 'Arriving'
                  when problem is null then 'Ready to issue'
                  when invoice_state in ('Unpaid', 'Proforma', 'No invoice') and not override_release then 'Waiting payment'
                  else 'Waiting documents' end;
    return next;
  end loop;
end $function$;
revoke all on function public.kl_request_release(uuid, text) from public, anon; grant execute on function public.kl_request_release(uuid, text) to authenticated, service_role;
revoke all on function public.kl_do_board() from public, anon; grant execute on function public.kl_do_board() to authenticated, service_role;
drop function if exists public.tg_kl_release_ticks();
drop function if exists public.tg_kl_release_unticks();
drop function if exists public.tg_kl_release_ask_fixed();
drop function if exists public.tg_kl_bl_ticks_step();
drop function if exists public.tg_kl_do_ticks_step();
drop function if exists public._kl_tick_by_itself(uuid, text);
drop function if exists public.kl_release_state(uuid);
drop function if exists public.kl_line_do_not_needed(uuid, boolean, text);
drop function if exists public.kl_release_pass(uuid, text, text);
drop function if exists public.kl_agent_collection_list(uuid, uuid);
drop function if exists public.kl_agent_collected_undo(uuid, text);
drop function if exists public.kl_agent_collected(uuid, uuid, date, text, text, text);
drop function if exists public._kl_do_problem_portal(uuid);
drop function if exists public._kl_missing_money(uuid, text);
drop function if exists public._kl_release_text(uuid, text);
drop function if exists public._kl_release_rows(uuid);
drop function if exists public._kl_is_nvocc(uuid);
drop function if exists public._kl_invoice_kinds(uuid);
drop function if exists public._freight_terms(text);
drop function if exists public._kl_may_agent_collect();
-- the table kl_agent_collections and the new columns stay, so nothing anyone marked is lost. A pass made after 3521 covers everything again, as passes did before,
-- but not a pass for one of the two doors of an import, the House BL alone or the DO alone: the old rule would read it as a pass for both. Such a pass is set aside, whole, and comes back
-- when 3521 is run again; until then an Admin passes that booking anew.
do $p$ begin
  if exists (select 1 from public.release_overrides o join public.bookings b on b.id = o.booking_id and b.direction = 'Import' where o.what is not null) then
    create table if not exists public._release_overrides_3521 (like public.release_overrides);
    alter table public._release_overrides_3521 enable row level security;
    revoke all on public._release_overrides_3521 from public, anon, authenticated;
    with aside as (delete from public.release_overrides o using public.bookings b where b.id = o.booking_id and b.direction = 'Import' and o.what is not null
        and not exists (select 1 from public.release_overrides z where z.booking_id = o.booking_id and (z.what is null or z.what <> o.what)) returning o.*)
    insert into public._release_overrides_3521 select * from aside;
  end if;
end $p$;
delete from public._functions_before where migration = 3521 and signature = '(done)';
