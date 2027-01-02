-- 0229 (RKS): no booking delete at all, reuse of a Cancelled booking, approved purchase invoices on the agent SOA,
-- the USD bank columns, and the document fee never blocks. NOT APPLIED until Ameya says yes.

-- 1. A booking is never deleted, not even by an Admin. The server refuses a DELETE of an RKS ff_shipments row
--    (old Bin items stay restorable; the one sanctioned path is the go-live "Clear test data", which sets a flag for its own statement).
create or replace function public.guard_no_booking_delete() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if public.is_rks_tenant(old.tenant_id) and coalesce(current_setting('app.go_live_clear', true), '') <> '1' then
    raise exception 'A booking is never deleted. Put it on hold, or cancel it.' using errcode = 'restrict_violation';
  end if;
  return old;
end $fn$;
drop trigger if exists aa_guard_no_booking_delete on public.ff_shipments;
create trigger aa_guard_no_booking_delete before delete on public.ff_shipments for each row execute function public.guard_no_booking_delete();

-- Bin: a booking can still be restored, but no longer removed for good
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.bin_purge(text,uuid,text)'::regprocedure);
  v_new := replace(v_def, 'delete from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is not null;',
                   $r$raise exception 'A booking is never deleted. Restore it from the Bin instead.' using errcode = 'restrict_violation';$r$);
  if v_new = v_def then raise exception 'bin_purge patch did not apply'; end if;
  execute v_new;
end $$;

-- go-live Clear test data: test rows only, flag set for its own delete
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.clear_test_data(text,text,boolean)'::regprocedure);
  v_new := replace(v_def, $a$execute format('delete from public.%I where ctid in (select row_id from _ct where tbl = %L)', r.tbl, r.tbl);$a$,
                   $b$perform set_config('app.go_live_clear', '1', true);
    execute format('delete from public.%I where ctid in (select row_id from _ct where tbl = %L)', r.tbl, r.tbl);$b$);
  if v_new = v_def then raise exception 'clear_test_data patch did not apply'; end if;
  -- the dry run must run no DELETE without a WHERE (pg-safeupdate refuses it): clearing the work table gets an explicit WHERE
  v_def := v_new;
  v_new := replace(v_def, E'  delete from _ct;', E'  delete from _ct where depth >= 0;');
  if v_new = v_def then raise exception 'clear_test_data work-table patch did not apply'; end if;
  execute v_new;
end $$;

-- the "uncancel" message points to Reuse instead of saying "never reused"
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.set_ff_flag(uuid,text,text)'::regprocedure);
  v_new := replace(v_def, 'A cancelled booking can never be reopened or reused, and its number is never used again.',
                   'A cancelled booking is not reopened here. Use "Reuse for another booking" (an Admin approves it); the number is kept.');
  if v_new = v_def then raise exception 'set_ff_flag patch did not apply'; end if;
  execute v_new;
end $$;

-- 2. A Cancelled booking can be reused as well as a Held one. Same Admin approval, number kept, History snapshot.
create or replace function public.request_booking_reuse(p_id uuid, p_new jsonb, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_old jsonb;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not (s.on_hold or s.workflow_status = 'Cancelled') then raise exception 'Only a booking on hold or a cancelled booking can be reused.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = p_id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind <> 'Proforma')
     or exists (select 1 from public.vendor_bills v where v.ff_shipment_id = p_id and coalesce(v.status, '') ilike 'approved%') then
    raise exception 'This booking has an invoice, a credit note or an approved vendor bill, so it cannot be reused.' using errcode = 'restrict_violation';
  end if;
  v_old := jsonb_build_object('customer_name', s.customer_name, 'origin', s.origin, 'destination', s.destination, 'mode', s.mode, 'booking_type', s.booking_type, 'number_of_containers', s.number_of_containers);
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_reuse', p_id::text, s.ref, 'Reuse booking ' || s.ref || ': ' || trim(p_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending',
          jsonb_build_object('old', v_old, 'new', p_new, 'reason', trim(p_reason), 'was_cancelled', s.workflow_status = 'Cancelled'));
end $$;

create or replace function public.approve_booking_reuse(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; s public.ff_shipments%rowtype; n jsonb; v_me text; v_was_cancelled boolean;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_reuse' and status = 'Pending';
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if not public._admin_in(a.tenant_id) then raise exception 'Only an Admin can approve a reuse.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = a.entity_id::uuid and tenant_id = a.tenant_id;
  if not (s.on_hold or s.workflow_status = 'Cancelled') then raise exception 'Only a booking on hold or a cancelled booking can be reused.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = s.id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind <> 'Proforma')
     or exists (select 1 from public.vendor_bills v where v.ff_shipment_id = s.id and coalesce(v.status, '') ilike 'approved%') then
    raise exception 'This booking now has an invoice, a credit note or an approved vendor bill, so it cannot be reused.' using errcode = 'restrict_violation';
  end if;
  v_was_cancelled := s.workflow_status = 'Cancelled';
  n := a.payload -> 'new';
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_reuse_history (tenant_id, ff_shipment_id, old_values, new_values, reason, approved_by, approved_by_name)
  values (s.tenant_id, s.id, a.payload -> 'old', n, a.payload ->> 'reason', auth.uid(), coalesce(v_me, 'Admin'));
  perform set_config('app.ff_flag', '1', true);
  update public.ff_shipments set
    customer_name = coalesce(nullif(n ->> 'customer_name', ''), customer_name), origin = coalesce(nullif(n ->> 'origin', ''), origin),
    destination = coalesce(nullif(n ->> 'destination', ''), destination), mode = coalesce(nullif(n ->> 'mode', ''), mode),
    booking_type = coalesce(nullif(n ->> 'booking_type', ''), booking_type), number_of_containers = coalesce(nullif(n ->> 'number_of_containers', ''), number_of_containers),
    on_hold = false, hold_reason = null, reused_at = now(),
    workflow_status = case when v_was_cancelled then 'Booked' else workflow_status end,
    cancelled_reason = case when v_was_cancelled then null else cancelled_reason end,
    cancelled_at = case when v_was_cancelled then null else cancelled_at end
   where id = s.id;
  perform set_config('app.ff_flag', '', true);
  update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by = auth.uid(), unticked_by_name = coalesce(v_me, 'Admin'), untick_reason = 'Booking reused'
   where ff_shipment_id = s.id and unticked_at is null;
  perform public.ff_recompute_lifecycle(s.id);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = p_approval;
end $$;

-- 3. Approved purchase invoices on the agent's SOA: what we owe, in the bill's own currency, reduced by what was paid. Admin only.
--    Unapproved (Waiting / Rejected) bills never appear. No exchange rate is guessed: payments are held in INR, so the paid part in the
--    bill's currency is the bill's amount times the share of the approved INR value already paid.
create or replace function public.soa_purchase_bills(p_agent uuid, p_month date)
returns table (bill_id uuid, bill_no text, vendor_invoice_no text, bill_date date, booking_ref text, ff_shipment_id uuid, currency text, amount numeric, paid numeric, outstanding numeric, status text)
language sql stable security definer set search_path to 'public' as $$
  select b.id, b.bill_no, b.vendor_invoice_no, b.bill_date, f.ref, b.ff_shipment_id, b.currency, b.amount,
         round(b.amount * coalesce(b.paid_inr, 0) / nullif(b.amount_inr, 0), 2),
         round(b.amount - b.amount * coalesce(b.paid_inr, 0) / nullif(b.amount_inr, 0), 2),
         b.status
    from public.vendor_bills b join public.ff_shipments f on f.id = b.ff_shipment_id
   where public.auth_role() = 'admin' and b.tenant_id = public.auth_tenant_id()
     and b.purchase and b.vendor_agent_id = p_agent and b.status in ('Approved', 'Part paid', 'Paid')
     and not coalesce(f.is_test, false)
     and b.bill_date < (date_trunc('month', p_month) + interval '1 month')::date
     and (b.bill_date >= date_trunc('month', p_month)::date or b.status <> 'Paid')
   order by b.bill_date, b.bill_no
$$;
revoke all on function public.soa_purchase_bills(uuid, date) from public, anon;
grant execute on function public.soa_purchase_bills(uuid, date) to authenticated;

-- 4. USD bank details: the RKS default bank row already holds the ICICI name and account number, so the USD columns copy them (SWIFT is not known, so it is left empty)
update public.master_banks b set usd_bank_name = coalesce(b.usd_bank_name, b.name), usd_account_no = coalesce(b.usd_account_no, b.account_no)
 where public.is_rks_tenant(b.tenant_id) and b.is_default;

-- 5. The document fee never blocks. The fee is typed on the invoice line each time; the master price is only an optional prefill.
create or replace function public.document_fee_for(p_doc_type text) returns numeric
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_row public.document_fees%rowtype;
begin
  select * into v_row from public.document_fees where tenant_id = public.auth_tenant_id() and doc_type = p_doc_type;
  if not found or v_row.status in ('Test data', 'Free') then return 0; end if;
  return coalesce(v_row.amount, 0);
end $fn$;

-- the go-live "Masters" check no longer needs a priced document fee (the fee is typed on the invoice line)
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.readiness_checks()'::regprocedure);
  v_new := replace(v_def, 'and n_inco > 0 and n_fee > 0 and n_lc > 0', 'and n_inco > 0 and n_lc > 0');
  if v_new = v_def then raise exception 'readiness_checks patch did not apply'; end if;
  execute v_new;
end $$;

-- KYC gate holes (found proving F6 on Mumbai): for a Pending KYC / Rejected / Suspended person auth_role() is NULL, so
-- "auth_role() <> 'admin'" was NULL and the "Ask Admin to complete your KYC" refusal never fired; and has_tab() fell through to TRUE
-- because the tenant is NULL too. (RLS already showed them nothing; this makes the refusal and the tabs agree.)
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.guard_approval_decision()'::regprocedure);
  v_new := replace(v_def, $a$if public.auth_role() <> 'admin' and v_status in ('Pending KYC', 'Rejected', 'Suspended') then$a$, $b$if coalesce(public.auth_role(), '') <> 'admin' and v_status in ('Pending KYC', 'Rejected', 'Suspended') then$b$);
  if v_new = v_def then raise exception 'guard_approval_decision patch did not apply'; end if;
  execute v_new;
  v_def := pg_get_functiondef('public.has_tab(text)'::regprocedure);
  v_new := replace(v_def, $a$if not public.is_rks_tenant(v_ten) then return true; end if;$a$, $b$select status into v_status from public.profiles where id = auth.uid();
  if v_status in ('Pending KYC', 'Rejected', 'Suspended') then return false; end if;
  if not public.is_rks_tenant(v_ten) then return true; end if;$b$);
  if v_new = v_def then raise exception 'has_tab patch did not apply'; end if;
  execute v_new;
end $$;

-- The Approvals page decides a credit/debit note by changing the approval row, which never went through approve_note,
-- so an oversize credit note could still be approved there. The credit cap is now checked when the approval is decided, whatever the route.
create or replace function public.guard_note_approval_cap() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if old.status = 'Pending' and new.status = 'Approved' and new.entity_type = 'invoice_note' then
    perform public._cn_assert(new.entity_id::uuid);
  end if;
  return new;
end $fn$;
drop trigger if exists aa_guard_note_approval_cap on public.approvals;
create trigger aa_guard_note_approval_cap before update of status on public.approvals for each row execute function public.guard_note_approval_cap();

-- Operations can edit the free booking fields too (special handling, days of credit, agent booking no., air fields), as F3d says; the key fields still need approval.
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.guard_ff_booking_edit2()'::regprocedure);
  v_new := replace(v_def, $a$in ('admin', 'documentation') then return new; end if;$a$, $b$in ('admin', 'documentation', 'ops') then return new; end if;$b$);
  if v_new = v_def then raise exception 'guard_ff_booking_edit2 patch did not apply'; end if;
  execute v_new;
end $$;

-- Lifecycle money steps are decided by the invoices, not by a tick: "invoice raised" needs an issued Tax Invoice, "paid" needs it paid,
-- and the closing step needs an issued invoice (an Admin may close without one by typing a reason in the note).
do $$
declare v_def text; v_new text; blk text;
begin
  blk := $b$  declare v_inv boolean;
  begin
    if public.is_rks_tenant(s.tenant_id) and auth.uid() is not null then
      v_inv := exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = s.tenant_id and i.doc_kind = 'Tax Invoice' and i.locked_at is not null
                         and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'));
      if st.name ilike '%invoice raised%' and not v_inv then
        raise exception 'No invoice has been issued for this booking yet. Issue the invoice first, then tick this step.' using errcode = 'restrict_violation';
      end if;
      if st.name ilike '%paid%' and st.name not ilike '%early release%' then
        if not v_inv then raise exception 'No invoice has been issued for this booking yet, so it cannot be paid.' using errcode = 'restrict_violation'; end if;
        if exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = s.tenant_id and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null
                      and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft', 'Paid') and i.paid_at is null) then
          raise exception 'The invoice is not paid yet. Record the payment first, then tick this step.' using errcode = 'restrict_violation';
        end if;
      end if;
      if st.is_closing and not v_inv and not (public.auth_role() = 'admin' and length(trim(coalesce(p_note, ''))) > 0) then
        raise exception 'This booking has no issued invoice, so it cannot be closed. An Admin can close it with a reason in the note.' using errcode = 'restrict_violation';
      end if;
    end if;
  end;
$b$;
  v_def := pg_get_functiondef('public.tick_ff_step(uuid,uuid,date,text)'::regprocedure);
  v_new := replace(v_def, E'  if st.name = ''Sailed on board'' and', blk || E'  if st.name = ''Sailed on board'' and');
  if v_new = v_def then raise exception 'tick_ff_step patch did not apply'; end if;
  execute v_new;
end $$;
