-- 0235: Siddharth's 7 Dec changes, batch 5 (close). RKS only; Kinetic keeps its behaviour.
--  1. Phase 35: Close booking.
--     - A close request goes to Admin. It can be sent only when (a) the lifecycle's closing step ("Costing reviewed and job closed" /
--       "Job closed") is ticked and (b) every Tax Invoice and Debit Note of the booking is fully paid (drafts count as unpaid).
--       An Admin who presses Close closes at once (they are the approver).
--     - On approval the booking is closed: the booking, its containers and container marks, documents (files, drafts, records), rates
--       (lines and costs), invoices (and lines) and lifecycle ticks are read-only ON THE SERVER, for every user and every route
--       (screen, RPC, direct API). Only system jobs without a signed-in user pass.
--     - "Request edit" sends a reason (and optionally a number of hours) to Approvals. On approval the booking is open for that many
--       hours, or until someone presses "Close again". Each step is in the audit trail.
--  2. Phase 31: a financial year closes only when every booking created in it (booking date = created_at in IST, the Phase 19B answer)
--     is Closed or Cancelled. Test bookings are not counted. year_open_bookings() lists the ones still open.

-- 1a. Columns -------------------------------------------------------------------------------------------------------------------------
alter table public.ff_shipments
  add column if not exists closed_at timestamptz,
  add column if not exists closed_by text,
  add column if not exists reopen_until timestamptz;   -- set while an approved edit is open; 'infinity' = until closed again

alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array['bl_edit', 'invoice', 'repair_estimate', 'booking_request',
  'credit_note', 'credit_hold', 'blacklist', 'agent_gate', 'leave_request', 'booking_field_edit', 'ff_field_edit', 'party_document', 'booking_costing', 'portal_account',
  'bl_draft_inputs', 'bl_draft_to_real', 'hs_code_addition', 'document_request', 'amendment_request', 'master_change', 'mark_as_paid', 'document_fee_change',
  'quotation_margin', 'vendor_bill_variance', 'discount', 'invoice_release', 'identity_change', 'hazardous_cargo', 'booking_delete', 'booking_resume', 'booking_reuse',
  'agent_charges', 'soa_reopen', 'soa_no_carry', 'invoice_note', 'detention_waiver_early', 'do_release', 'booking_change', 'master_addition', 'invoice_identity',
  'booking_close', 'booking_reopen']));

alter table public.audit_log drop constraint if exists audit_log_action_check;
alter table public.audit_log add constraint audit_log_action_check check (action = any (array['INSERT', 'UPDATE', 'DELETE', 'BL_SIGNED', 'SIGNING_PIN_SET', 'SIGNING_PIN_FAILED',
  'SIGNING_LOCKED_OUT', 'DOCUMENT_DOWNLOADED', 'VIEW_AS', 'ZOHO_CONNECTED', 'ZOHO_DISCONNECTED', 'BIN_RESTORED', 'BIN_PURGED', 'PERIOD_CLOSED', 'PERIOD_REOPENED', 'MONTHLY_EXPORT',
  'BOOKING_UNLOCKED', 'BOOKING_RELOCKED', 'BOOKING_EDITED_AFTER_CLOSE', 'BOOKING_CLOSED', 'BOOKING_REOPENED', 'BOOKING_RECLOSED', 'CONTAINER_DATE_STEP_NOT_TICKED']));

-- 1b. Helpers -------------------------------------------------------------------------------------------------------------------------
create or replace function public.ff_booking_locked(p_ff uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select s.closed_at is not null and (s.reopen_until is null or s.reopen_until < now()) from public.ff_shipments s where s.id = p_ff), false)
$$;
grant execute on function public.ff_booking_locked(uuid) to authenticated;

-- What still stops a booking from closing, in words. Empty = it can close.
create or replace function public.booking_close_blockers(p_ff uuid) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare v text[] := '{}'; v_unpaid text;
begin
  if not exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and st.is_closing) then
    v := v || 'the lifecycle''s last step ("job closed") is not ticked'::text;
  end if;
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'draft ' || i.doc_kind) || case when coalesce(i.status, '') = 'Draft' then ' (draft)' else '' end, ', ' order by i.created_at)
    into v_unpaid
    from public.invoices i
   where i.ff_shipment_id = p_ff and i.deleted_at is null and i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Cancelled'
     and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0);
  if v_unpaid is not null then v := v || ('these invoices are not fully paid: ' || v_unpaid); end if;
  return v;
end $$;
revoke all on function public.booking_close_blockers(uuid) from public, anon;
grant execute on function public.booking_close_blockers(uuid) to authenticated;

-- The actual close (used by the Admin's own Close and by the approval).
create or replace function public._close_booking(p_ff uuid, p_by text, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b text[];
begin
  b := public.booking_close_blockers(p_ff);
  if array_length(b, 1) > 0 then raise exception 'This booking cannot close yet: %.', array_to_string(b, '; ') using errcode = 'restrict_violation'; end if;
  perform set_config('app.booking_close', '1', true);
  update public.ff_shipments set closed_at = now(), closed_by = p_by, reopen_until = null where id = p_ff;
  perform set_config('app.booking_close', '', true);
  perform public.audit_event('BOOKING_CLOSED', 'ff_shipments', p_ff, jsonb_build_object('by', p_by, 'note', p_note));
end $$;
revoke all on function public._close_booking(uuid, text, text) from public, anon, authenticated;

-- 1c. Close: request (or close at once for an Admin) -----------------------------------------------------------------------------------
create or replace function public.request_booking_close(p_ff uuid, p_note text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_me text; b text[];
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.is_rks_tenant(s.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.has_tab_edit('freight') then raise exception 'You can see Bookings but not change them.' using errcode = 'insufficient_privilege'; end if;
  if s.workflow_status = 'Cancelled' then raise exception 'A cancelled booking is not closed.' using errcode = 'restrict_violation'; end if;
  if s.closed_at is not null then raise exception 'This booking is already closed.' using errcode = 'restrict_violation'; end if;
  b := public.booking_close_blockers(p_ff);
  if array_length(b, 1) > 0 then raise exception 'This booking cannot close yet: %.', array_to_string(b, '; ') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public.auth_role() = 'admin' then
    perform public._close_booking(p_ff, coalesce(v_me, 'Admin'), p_note);
    return 'closed';
  end if;
  if exists (select 1 from public.approvals where entity_type = 'booking_close' and entity_id = p_ff::text and status = 'Pending') then
    raise exception 'A close request for this booking is already waiting for an Admin.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (s.tenant_id, 'booking_close', p_ff::text, null, s.ref, 'Close booking ' || coalesce(s.ref, '') || coalesce(' (' || nullif(trim(p_note), '') || ')', ''),
          coalesce(v_me, 'Staff'), auth.uid(), 'Pending', jsonb_build_object('note', p_note));
  return 'requested';
end $$;
revoke all on function public.request_booking_close(uuid, text) from public, anon;
grant execute on function public.request_booking_close(uuid, text) to authenticated;

create or replace function public.decide_booking_close(p_approval uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_close';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide this.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'A rejection needs a reason.' using errcode = 'restrict_violation'; end if;
    update public.approvals set status = 'Rejected', reject_reason = p_reason, decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
    return;
  end if;
  perform public._close_booking(a.entity_id::uuid, coalesce(v_me, 'Admin'), a.payload ->> 'note');   -- re-checks the conditions now
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;
revoke all on function public.decide_booking_close(uuid, boolean, text) from public, anon;
grant execute on function public.decide_booking_close(uuid, boolean, text) to authenticated;

-- 1d. Edit a closed booking: request, decide, close again -----------------------------------------------------------------------------
create or replace function public.request_booking_reopen(p_ff uuid, p_reason text, p_hours integer) returns text
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_me text;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.is_rks_tenant(s.tenant_id) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_booking_locked(p_ff) then raise exception 'This booking is not closed.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_hours is not null and (p_hours < 1 or p_hours > 720) then raise exception 'Choose between 1 and 720 hours, or leave it empty for "until closed again".' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public.auth_role() = 'admin' then
    perform set_config('app.booking_close', '1', true);
    update public.ff_shipments set reopen_until = case when p_hours is null then 'infinity'::timestamptz else now() + make_interval(hours => p_hours) end where id = p_ff;
    perform set_config('app.booking_close', '', true);
    perform public.audit_event('BOOKING_REOPENED', 'ff_shipments', p_ff, jsonb_build_object('by', v_me, 'reason', trim(p_reason), 'hours', p_hours));
    return 'reopened';
  end if;
  if exists (select 1 from public.approvals where entity_type = 'booking_reopen' and entity_id = p_ff::text and status = 'Pending') then
    raise exception 'An edit request for this booking is already waiting for an Admin.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (s.tenant_id, 'booking_reopen', p_ff::text, s.ref,
          'Edit closed booking ' || coalesce(s.ref, '') || ' ' || case when p_hours is null then 'until closed again' else 'for ' || p_hours || ' h' end || ' (' || trim(p_reason) || ')',
          coalesce(v_me, 'Staff'), auth.uid(), 'Pending', jsonb_build_object('reason', trim(p_reason), 'hours', p_hours));
  return 'requested';
end $$;
revoke all on function public.request_booking_reopen(uuid, text, integer) from public, anon;
grant execute on function public.request_booking_reopen(uuid, text, integer) to authenticated;

create or replace function public.decide_booking_reopen(p_approval uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text; v_hours integer;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_reopen';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide this.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'A rejection needs a reason.' using errcode = 'restrict_violation'; end if;
    update public.approvals set status = 'Rejected', reject_reason = p_reason, decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
    return;
  end if;
  v_hours := nullif(a.payload ->> 'hours', '')::integer;
  perform set_config('app.booking_close', '1', true);
  update public.ff_shipments set reopen_until = case when v_hours is null then 'infinity'::timestamptz else now() + make_interval(hours => v_hours) end
   where id = a.entity_id::uuid and closed_at is not null;
  perform set_config('app.booking_close', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
  perform public.audit_event('BOOKING_REOPENED', 'ff_shipments', a.entity_id::uuid, jsonb_build_object('by', v_me, 'reason', a.payload ->> 'reason', 'hours', v_hours, 'approval', a.id));
end $$;
revoke all on function public.decide_booking_reopen(uuid, boolean, text) from public, anon;
grant execute on function public.decide_booking_reopen(uuid, boolean, text) to authenticated;

-- Close an approved edit early. No approval needed: the booking was already approved as closed.
create or replace function public.reclose_booking(p_ff uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and closed_at is not null and reopen_until is not null) then
    raise exception 'This booking is not open for an edit.' using errcode = 'restrict_violation';
  end if;
  if not public.has_tab('freight') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.booking_close', '1', true);
  update public.ff_shipments set reopen_until = null where id = p_ff;
  perform set_config('app.booking_close', '', true);
  perform public.audit_event('BOOKING_RECLOSED', 'ff_shipments', p_ff, jsonb_build_object('by', v_me));
end $$;
revoke all on function public.reclose_booking(uuid) from public, anon;
grant execute on function public.reclose_booking(uuid) to authenticated;

-- 1e. The lock. TG_ARGV[0] says how to find the booking: self (ff_shipments), ff (ff_shipment_id), rate (via rate_line_id), invoice (via invoice_id).
create or replace function public.guard_closed_booking() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_row jsonb; v_ff uuid; v_ff2 uuid;
begin
  if auth.uid() is null or coalesce(current_setting('app.booking_close', true), '') = '1' then return coalesce(new, old); end if;
  v_row := to_jsonb(coalesce(old, new));
  if tg_argv[0] = 'self' then v_ff := (v_row ->> 'id')::uuid;
  elsif tg_argv[0] = 'ff' then v_ff := nullif(v_row ->> 'ff_shipment_id', '')::uuid; if tg_op = 'UPDATE' then v_ff2 := nullif(to_jsonb(new) ->> 'ff_shipment_id', '')::uuid; end if;
  elsif tg_argv[0] = 'rate' then select l.ff_shipment_id into v_ff from public.ff_rate_lines l where l.id = nullif(v_row ->> 'rate_line_id', '')::uuid;
  elsif tg_argv[0] = 'invoice' then select i.ff_shipment_id into v_ff from public.invoices i where i.id = nullif(v_row ->> 'invoice_id', '')::uuid;
  end if;
  if (v_ff is not null and public.ff_booking_locked(v_ff)) or (v_ff2 is not null and v_ff2 is distinct from v_ff and public.ff_booking_locked(v_ff2)) then
    raise exception 'This booking is closed and read-only. Use "Request edit" to ask an Admin to open it.' using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end $$;

do $$
declare r record;
begin
  for r in select * from (values
    ('ff_shipments', 'self'), ('ff_containers', 'ff'), ('ff_container_activity_marks', 'ff'),
    ('ff_doc_files', 'ff'), ('ff_documents', 'ff'), ('ff_doc_drafts', 'ff'),
    ('ff_rate_lines', 'ff'), ('ff_rate_costs', 'rate'),
    ('invoices', 'ff'), ('invoice_lines', 'invoice'),
    ('ff_lifecycle_ticks', 'ff')
  ) v(tbl, how) loop
    execute format('drop trigger if exists a1_guard_closed_booking on public.%I', r.tbl);
    execute format('create trigger a1_guard_closed_booking before insert or update or delete on public.%I for each row execute function public.guard_closed_booking(%L)', r.tbl, r.how);
  end loop;
end $$;

-- 1f. Approvals matrix: the two new types.
create or replace function public.approval_matrix() returns table (entity_type text, label text, second_admin boolean)
language sql stable security definer set search_path to 'public' as $$
  select * from (values
    ('invoice_note','Credit and debit notes',false),
    ('booking_change','Change of a key booking field',false),
    ('booking_resume','Resume a held booking',false),
    ('booking_reuse','Reuse a held booking',false),
    ('booking_close','Close a booking',false),
    ('booking_reopen','Edit a closed booking',false),
    ('vendor_bill_variance','Vendor bills (purchase invoices)',false),
    ('invoice_release','Release before payment',false),
    ('master_change','New master record',false),
    ('master_addition','Master entry added from a booking (already in use)',false),
    ('invoice_identity','Invoice identity (address, LUT, bank, terms)',false),
    ('portal_account','Portal logins',false),
    ('hazardous_cargo','Hazardous booking',false),
    ('booking_field_edit','Edit a locked document field (new version)',false),
    ('credit_note','Invoice change',false),
    ('mark_as_paid','Payments',false),
    ('detention_waiver_early','Early release of a detention waiver',false),
    ('agent_charges','Change to agreed charges',true),
    ('soa_reopen','Reopen a Completed SOA',true),
    ('soa_no_carry','Do not carry forward an SOA balance',true)
  ) v(entity_type, label, second_admin) where public.auth_tenant_id() is not null
$$;

-- 2. Phase 31: year close needs every booking of the year Closed or Cancelled ------------------------------------------------------------
create or replace function public.year_open_bookings(p_start date) returns table (id uuid, ref text, customer_name text, booked_on date, workflow_status text)
language sql stable security definer set search_path to 'public' as $$
  select s.id, s.ref, s.customer_name, (s.created_at at time zone 'Asia/Kolkata')::date, s.workflow_status
    from public.ff_shipments s
   where s.tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin' and public.is_rks_tenant(s.tenant_id)
     and s.deleted_at is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled' and s.closed_at is null
     and (s.created_at at time zone 'Asia/Kolkata')::date between p_start and (p_start + interval '1 year' - interval '1 day')::date
   order by s.created_at
$$;
revoke all on function public.year_open_bookings(date) from public, anon;
grant execute on function public.year_open_bookings(date) to authenticated;

create or replace function public.close_period(p_kind text, p_start date) returns uuid
language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_end date; v_id uuid; v_me text; v_months int; v_open int; v_refs text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can close a period.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_kind = 'month' then
    p_start := date_trunc('month', p_start)::date; v_end := (p_start + interval '1 month' - interval '1 day')::date;
  elsif p_kind = 'year' then
    if extract(month from p_start) <> 4 or extract(day from p_start) <> 1 then raise exception 'A financial year starts on 1 April.' using errcode = 'restrict_violation'; end if;
    v_end := (p_start + interval '1 year' - interval '1 day')::date;
    select count(*) into v_months from public.period_closes where tenant_id = v_ten and kind = 'month' and status = 'Closed' and period_start between p_start and v_end;
    if v_months < 12 then raise exception 'Close every month of the year first (% of 12 closed).', v_months using errcode = 'restrict_violation'; end if;
    -- 7 Dec (Phase 31), RKS: every booking of the year must be Closed or Cancelled
    if public.is_rks_tenant(v_ten) then
      select count(*), string_agg(coalesce(ref, '(no ref)'), ', ' order by booked_on) filter (where rn <= 10) into v_open, v_refs
        from (select o.*, row_number() over (order by o.booked_on) rn from public.year_open_bookings(p_start) o) x;
      if v_open > 0 then
        raise exception '% booking(s) of this year are not closed or cancelled yet: %. Close them first.', v_open,
          v_refs || case when v_open > 10 then ' and ' || (v_open - 10) || ' more' else '' end
          using errcode = 'restrict_violation';
      end if;
    end if;
  else raise exception 'Close a month or a year.' using errcode = 'restrict_violation'; end if;
  if v_end >= current_date then raise exception 'A period can be closed only after its last day has passed.' using errcode = 'restrict_violation'; end if;
  insert into public.period_closes (tenant_id, kind, period_start, period_end, status, closed_by, closed_at) values (v_ten, p_kind, p_start, v_end, 'Closed', coalesce(v_me, 'Admin'), now())
  on conflict (tenant_id, kind, period_start) do update set status = 'Closed', closed_by = coalesce(v_me, 'Admin'), closed_at = now()
  where public.period_closes.status = 'Reopened'
  returning id into v_id;
  if v_id is null then raise exception 'That period is already closed.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'year' then
    delete from public.period_carry_forward where period_close_id = v_id;
    insert into public.period_carry_forward (tenant_id, period_close_id, invoice_id, invoice_ref, party_name, currency, amount, invoice_date, due_date)
    select i.tenant_id, v_id, i.id, coalesce(i.erp_ref, i.invoice_no), i.party_name, i.currency, public._invoice_balance(i.id), coalesce(i.invoice_date, i.created_at::date), i.due_date
      from public.invoices i
     where i.tenant_id = v_ten and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and public._invoice_balance(i.id) > 0 and coalesce(i.status, '') <> 'Cancelled'
       and coalesce(i.invoice_date, i.created_at::date) between p_start and v_end;
  end if;
  perform public.audit_event('PERIOD_CLOSED', 'period_closes', v_id, jsonb_build_object('kind', p_kind, 'start', p_start, 'end', v_end));
  return v_id;
end $function$;
