-- 0228: fix/rks-u-perf. NOT APPLIED: waits for Ameya's yes.
-- TEST found: an INR 52,500 credit note against a 20,160 invoice saved as a draft, went for approval and was approved.
-- Only issuing was refused (0216 guard_note_issue). Now the cap is checked at SAVE, at REQUEST-APPROVAL and at APPROVE, as well as at issue.
-- The cap is the invoice total less the credit notes already issued against it (the same figure as the issue check).
-- Message: "Credit note is more than the invoice balance (₹X left)".
-- A booking on hold already refuses a new invoice at the server (0217 aa_guard_held_invoice); the app now disables "+ Add" with an "On hold" tooltip.

create or replace function public._cn_left(p_against uuid, p_exclude uuid) returns numeric
language sql stable security definer set search_path to 'public' as $$
  select a.grand_total - coalesce((select sum(c.grand_total) from public.invoices c
                                    where c.against_invoice_id = a.id and c.doc_kind = 'Credit Note' and c.id <> coalesce(p_exclude, '00000000-0000-0000-0000-000000000000'::uuid)
                                      and c.locked_at is not null and c.deleted_at is null and coalesce(c.status, '') <> 'Cancelled'), 0)
    from public.invoices a where a.id = p_against
$$;
revoke all on function public._cn_left(uuid, uuid) from public, anon, authenticated;

create or replace function public._cn_assert(p_note uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare n public.invoices%rowtype; v_left numeric;
begin
  select * into n from public.invoices where id = p_note;
  if not found or n.doc_kind <> 'Credit Note' or n.against_invoice_id is null or not public.is_rks_tenant(n.tenant_id) then return; end if;
  v_left := coalesce(public._cn_left(n.against_invoice_id, n.id), 0);
  if coalesce(n.grand_total, 0) > v_left + 0.005 then
    raise exception 'Credit note is more than the invoice balance (% left)', (case when n.currency = 'INR' then '₹' else n.currency || ' ' end) || to_char(greatest(v_left, 0), 'FM999G999G990D00') using errcode = 'restrict_violation';
  end if;
end $$;
revoke all on function public._cn_assert(uuid) from public, anon, authenticated;

-- at save: the header total is written by save_invoice, so the check runs whenever the total or the linked invoice changes
create or replace function public.guard_cn_cap() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_left numeric;
begin
  if auth.uid() is null or new.doc_kind <> 'Credit Note' or new.against_invoice_id is null or new.deleted_at is not null then return new; end if;
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  v_left := coalesce(public._cn_left(new.against_invoice_id, new.id), 0);
  if coalesce(new.grand_total, 0) > v_left + 0.005 then
    raise exception 'Credit note is more than the invoice balance (% left)', (case when new.currency = 'INR' then '₹' else new.currency || ' ' end) || to_char(greatest(v_left, 0), 'FM999G999G990D00') using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists aa_guard_cn_cap on public.invoices;
create trigger aa_guard_cn_cap before insert or update of grand_total, against_invoice_id, doc_kind on public.invoices for each row execute function public.guard_cn_cap();

-- at request-approval (both versions: the editor calls the one-argument form, the Approvals path the two-argument form)
create or replace function public.request_note_approval(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare i record;
begin
  select * into i from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and doc_kind in ('Credit Note', 'Debit Note');
  if not found or i.locked_at is not null then raise exception 'That note cannot be sent for approval.'; end if;
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Admin and Finance can raise notes.' using errcode = 'insufficient_privilege'; end if;
  perform public._cn_assert(p_id);
  update public.invoices set note_requested_by = auth.uid() where id = p_id;
  perform public.notify_admins(i.tenant_id, 'approval_waiting', 'Approval waiting', i.doc_kind || ' ' || coalesce(i.erp_ref, i.invoice_no, '') || ' for ' || coalesce(i.party_name, 'a customer'), '/accounts');
end $$;

create or replace function public.request_note_approval(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare inv public.invoices%rowtype;
begin
  if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can raise a debit or credit note.' using errcode = 'insufficient_privilege'; end if;
  select * into inv from public.invoices where id = p_id and tenant_id = public.auth_tenant_id() and made_in_erp and doc_kind in ('Credit Note', 'Debit Note');
  if not found then raise exception 'That note does not exist.' using errcode = 'no_data_found'; end if;
  if inv.locked_at is not null then raise exception 'This note is already created.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if inv.against_invoice_id is null then raise exception 'Link the original Tax Invoice first.' using errcode = 'restrict_violation'; end if;
  perform public._cn_assert(p_id);
  if exists (select 1 from public.approvals a where a.entity_type = 'invoice_note' and a.entity_id = p_id::text and a.status = 'Pending') then
    raise exception 'An approval request for this note is already waiting.' using errcode = 'restrict_violation';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (inv.tenant_id, 'invoice_note', p_id::text, inv.erp_ref, inv.doc_kind || ' ' || coalesce(inv.erp_ref, '') || ' for ' || coalesce(inv.party_name, '') || ', ' || inv.currency || ' ' || coalesce(inv.grand_total, 0)::text || ': ' || trim(p_reason),
          coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('reason', trim(p_reason), 'against', inv.against_invoice_id, 'amount', inv.grand_total, 'currency', inv.currency));
end $$;

-- at approve: the figure is checked again, because other credit notes may have been issued since the request
create or replace function public.approve_note(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can approve a note.' using errcode = 'insufficient_privilege'; end if;
  perform public._cn_assert(p_id);
  update public.invoices set note_approved_by = auth.uid(), note_approved_at = now()
   where id = p_id and tenant_id = public.auth_tenant_id() and doc_kind in ('Credit Note', 'Debit Note') and locked_at is null;
  if not found then raise exception 'That note cannot be approved.'; end if;
end $$;

revoke all on function public.request_note_approval(uuid), public.request_note_approval(uuid, text), public.approve_note(uuid) from public, anon;
grant execute on function public.request_note_approval(uuid), public.request_note_approval(uuid, text), public.approve_note(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Part 2 (TEST): two approvals and the go-live tools failed for an Admin who works in RKS but whose saved "active company" was Kinetic.
-- Cause: profiles.active_tenant_id is ONE value per login, shared by every tab and test run, and these functions read it.
-- (It is the saved ACTIVE company, not the home company.) test-admin's saved value is Kinetic Line although it is an Admin of RKS too.
--  a) approve_booking_resume / approve_booking_reuse / approve_booking_change now take the company from the REQUEST row and ask whether the caller
--     is an Admin of THAT company. They no longer depend on the shared active-company value. A non-member still gets nothing.
--  b) readiness_checks / clear_test_data / reset_counters / set_backup_confirmation still work on the active company (their counts come from it), but
--     when the caller is an RKS Admin whose active company is another one, they say so: "switch to RKS", instead of "Only an RKS Admin".
--     Non-Admins and non-RKS people are still refused. The app also re-asserts the active company just before it calls them.
create or replace function public._admin_in(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id
                  where m.user_id = auth.uid() and m.tenant_id = p_tenant and m.role = 'admin' and p.status = 'Active')
$$;
revoke all on function public._admin_in(uuid) from public, anon, authenticated;

create or replace function public._require_rks_admin() returns void
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.auth_role() = 'admin' and public.is_rks_tenant(public.auth_tenant_id()) then return; end if;
  if exists (select 1 from public.memberships m join public.tenants t on t.id = m.tenant_id where m.user_id = auth.uid() and m.role = 'admin' and t.name ilike 'rks%') then
    raise exception 'Your active company is not RKS. Switch to RKS and try again.' using errcode = 'restrict_violation';
  end if;
  raise exception 'Only an RKS Admin can do this.' using errcode = 'insufficient_privilege';
end $$;
revoke all on function public._require_rks_admin() from public, anon, authenticated;

create or replace function public.approve_booking_resume(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_resume' and status = 'Pending';
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if not public._admin_in(a.tenant_id) then raise exception 'Only an Admin can approve a resume.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.ff_flag', '1', true);
  update public.ff_shipments set on_hold = false, hold_reason = null where id = a.entity_id::uuid and tenant_id = a.tenant_id;
  perform set_config('app.ff_flag', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce((select name from public.profiles where id = auth.uid()), 'Admin'), decided_at = now() where id = p_approval;
end $$;

create or replace function public.approve_booking_reuse(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; s public.ff_shipments%rowtype; n jsonb; v_me text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_reuse' and status = 'Pending';
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if not public._admin_in(a.tenant_id) then raise exception 'Only an Admin can approve a reuse.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = a.entity_id::uuid and tenant_id = a.tenant_id;
  if not s.on_hold then raise exception 'Only a booking on hold can be reused.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.invoices i where i.ff_shipment_id = s.id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind <> 'Proforma') then
    raise exception 'This booking now has an invoice, so it cannot be reused.' using errcode = 'restrict_violation';
  end if;
  n := a.payload -> 'new';
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_reuse_history (tenant_id, ff_shipment_id, old_values, new_values, reason, approved_by, approved_by_name)
  values (s.tenant_id, s.id, a.payload -> 'old', n, a.payload ->> 'reason', auth.uid(), coalesce(v_me, 'Admin'));
  perform set_config('app.ff_flag', '1', true);
  update public.ff_shipments set
    customer_name = coalesce(nullif(n ->> 'customer_name', ''), customer_name), origin = coalesce(nullif(n ->> 'origin', ''), origin),
    destination = coalesce(nullif(n ->> 'destination', ''), destination), mode = coalesce(nullif(n ->> 'mode', ''), mode),
    booking_type = coalesce(nullif(n ->> 'booking_type', ''), booking_type), number_of_containers = coalesce(nullif(n ->> 'number_of_containers', '')::int, number_of_containers),
    on_hold = false, hold_reason = null, reused_at = now()
   where id = s.id;
  perform set_config('app.ff_flag', '', true);
  update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by = auth.uid(), unticked_by_name = coalesce(v_me, 'Admin'), untick_reason = 'Booking reused'
   where ff_shipment_id = s.id and unticked_at is null;
  perform public.ff_recompute_lifecycle(s.id);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = p_approval;
end $$;

create or replace function public.approve_booking_change(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; ch jsonb; r public.ff_shipments%rowtype; v_me text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_change' and status = 'Pending';
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if not public._admin_in(a.tenant_id) then raise exception 'Only an Admin can approve a booking change.' using errcode = 'insufficient_privilege'; end if;
  ch := a.payload -> 'new';
  r := jsonb_populate_record(null::public.ff_shipments, ch);
  perform set_config('app.key_change', '1', true);
  update public.ff_shipments s set
    booking_type = case when ch ? 'booking_type' then r.booking_type else s.booking_type end,
    incoterm = case when ch ? 'incoterm' then r.incoterm else s.incoterm end,
    customer_name = case when ch ? 'customer_name' then r.customer_name else s.customer_name end,
    booking_party_id = case when ch ? 'booking_party_id' then r.booking_party_id else s.booking_party_id end,
    port_of_loading = case when ch ? 'port_of_loading' then r.port_of_loading else s.port_of_loading end,
    port_of_loading_id = case when ch ? 'port_of_loading_id' then r.port_of_loading_id else s.port_of_loading_id end,
    destination = case when ch ? 'destination' then r.destination else s.destination end,
    destination_port_id = case when ch ? 'destination_port_id' then r.destination_port_id else s.destination_port_id end,
    line_name = case when ch ? 'line_name' then r.line_name else s.line_name end,
    line_id = case when ch ? 'line_id' then r.line_id else s.line_id end,
    edit_reason = a.payload ->> 'reason'
   where s.id = a.entity_id::uuid and s.tenant_id = a.tenant_id;
  perform set_config('app.key_change', '', true);
  select name into v_me from public.profiles where id = auth.uid();
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = p_approval;
end $$;
revoke all on function public.approve_booking_resume(uuid), public.approve_booking_reuse(uuid), public.approve_booking_change(uuid) from public, anon;
grant execute on function public.approve_booking_resume(uuid), public.approve_booking_reuse(uuid), public.approve_booking_change(uuid) to authenticated;

-- b) the go-live tools: swap their one guard line for the helper (a text patch of the live definition, so nothing else in them can drift)
do $$
declare f text; d text; n int;
begin
  foreach f in array array['readiness_checks()', 'clear_test_data(text,text,boolean)', 'reset_counters(text,text,boolean)', 'set_backup_confirmation(text,integer,text)'] loop
    d := pg_get_functiondef(('public.' || f)::regprocedure);
    n := (length(d) - length(replace(d, 'if public.auth_role() <> ''admin'' or not public.is_rks_tenant(v_ten) then raise exception', ''))) / length('if public.auth_role() <> ''admin'' or not public.is_rks_tenant(v_ten) then raise exception');
    if n <> 1 then raise exception 'Expected one guard line in %, found %', f, n; end if;
    d := replace(d, 'if public.auth_role() <> ''admin'' or not public.is_rks_tenant(v_ten) then raise exception', 'perform public._require_rks_admin(); if false then raise exception');
    execute d;
  end loop;
end $$;
