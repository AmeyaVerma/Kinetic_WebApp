-- Phase 5: RKS workspace.
--   REQ-152  invoice records on freight shipments
--   REQ-146  vendor bills matched to a shipment's vendor lines, variance approval,
--            no financial close with an unmatched line
--   REQ-153  quotations: quote, vendor quotes, validity, margin approval, convert
--   REQ-155  rate cards (tariffs) that prefill costing
--   REQ-156  RKS approval types: margin, vendor-bill variance, discount, invoice release
-- Zoho stays the books; vendor bills are records.

------------------------------------------ Management must not write records
-- Definer functions that gate on is_staff() let Management (read-only) write.
-- Re-create each with is_staff_writer(), the same list minus Management.
do $$
declare r record; d text;
begin
  for r in
    select p.oid, p.proname from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.prosecdef
       and pg_get_functiondef(p.oid) like '%if not public.is_staff() then%'
  loop
    d := replace(pg_get_functiondef(r.oid), 'if not public.is_staff() then', 'if not public.is_staff_writer() then');
    execute d;
  end loop;
end $$;

------------------------------------------------------------ approval types
alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array[
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request',
  'booking_field_edit','ff_field_edit','party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real',
  'hs_code_addition','document_request','amendment_request','master_change','mark_as_paid','document_fee_change',
  'quotation_margin','vendor_bill_variance','discount','invoice_release']));

insert into public.security_settings (key, value) values ('rks_min_margin_pct', '10'::jsonb) on conflict (key) do nothing;

------------------------------------------- invoice records on a shipment
create or replace function public.create_ff_invoice_record(p_ff uuid, p_kind text, p_zoho_no text, p_amount numeric, p_currency text, p_bill_to text, p_pdf_path text default null)
returns text language plpgsql security definer set search_path to 'public' as $fn$
declare v_f public.ff_shipments%rowtype; v_series text; v_seq int; v_no text; v_me text;
begin
  if not public.is_staff_writer() then raise exception 'Only staff can add an invoice record.' using errcode = 'insufficient_privilege'; end if;
  if p_kind not in ('freight_and_locals', 'document') then raise exception 'Choose freight and locals, or document.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_zoho_no), '') = '' then raise exception 'Enter the Zoho invoice number. The invoice is raised in Zoho; this is only its record.' using errcode = 'restrict_violation'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the invoice amount.' using errcode = 'restrict_violation'; end if;
  if p_currency not in ('INR', 'USD') then raise exception 'Currency must be INR or USD.' using errcode = 'restrict_violation'; end if;
  select * into v_f from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That shipment does not exist.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.invoices where tenant_id = public.auth_tenant_id() and zoho_invoice_id = trim(p_zoho_no)) then
    raise exception 'Zoho invoice % is already recorded.', trim(p_zoho_no) using errcode = 'restrict_violation';
  end if;
  select coalesce(invoice_series, 'KLF') into v_series from public.company_settings where tenant_id = public.auth_tenant_id();
  select a.seq, a.invoice_no into v_seq, v_no from public.allocate_invoice_number(coalesce(v_series, 'KLF')) a;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.invoices
    (invoice_no, series, fy_code, seq, type, doc_kind, status, ff_shipment_id, party_id, party_name,
     invoice_date, currency, subtotal, total_inr, kind, zoho_invoice_id, pdf_path, published_to_portal, created_by, prepared_by)
  values
    (v_no, coalesce(v_series, 'KLF'), public.fy_code(), v_seq, 'AR', 'Tax Invoice', 'Draft', p_ff, v_f.booking_party_id,
     coalesce(nullif(trim(p_bill_to), ''), v_f.customer_name), current_date, p_currency, p_amount,
     case when p_currency = 'INR' then p_amount else 0 end, p_kind, trim(p_zoho_no), p_pdf_path, false, v_me, v_me);
  return v_no;
end $fn$;
revoke all on function public.create_ff_invoice_record(uuid, text, text, numeric, text, text, text) from public, anon;
grant execute on function public.create_ff_invoice_record(uuid, text, text, numeric, text, text, text) to authenticated;

------------------------------------------------------------- vendor bills
create table if not exists public.vendor_bills (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null default public.auth_tenant_id(),
  ff_shipment_id uuid not null references public.ff_shipments(id),
  vendor_line_id uuid not null references public.ff_vendor_lines(id),
  vendor_name    text,
  bill_no        text not null check (length(trim(bill_no)) > 0),
  bill_date      date not null default current_date,
  amount         numeric not null check (amount >= 0),
  currency       text not null default 'INR' check (currency in ('INR','USD')),
  fx_rate        numeric not null default 1 check (fx_rate > 0),
  amount_inr     numeric not null,
  variance_pct   numeric,
  status         text not null default 'Entered' check (status in ('Entered','Matched','Variance','Rejected','Paid')),
  approval_id    uuid,
  paid_at        timestamptz,
  created_by     text,
  created_at     timestamptz not null default now(),
  unique (tenant_id, vendor_name, bill_no)
);
alter table public.vendor_bills enable row level security;
drop policy if exists "read vendor bills" on public.vendor_bills;
create policy "read vendor bills" on public.vendor_bills for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.can_read_ff());
-- writes only through the functions below

create or replace function public.can_enter_vendor_bills() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','ops','finance')
$$;
revoke all on function public.can_enter_vendor_bills() from public, anon;
grant execute on function public.can_enter_vendor_bills() to authenticated;

create or replace function public.enter_vendor_bill(p_line uuid, p_bill_no text, p_bill_date date, p_amount numeric, p_currency text default 'INR', p_fx numeric default 1)
returns uuid language plpgsql security definer set search_path to 'public' as $fn$
declare l public.ff_vendor_lines%rowtype; v_inr numeric; v_var numeric; v_id uuid; v_me text; v_aid uuid; v_status text;
begin
  if not public.can_enter_vendor_bills() then raise exception 'Only Operations, Finance or Admin can enter a vendor bill.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.ff_vendor_lines where id = p_line and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That vendor line does not exist.' using errcode = 'no_data_found'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Enter the bill amount.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.vendor_bills where vendor_line_id = p_line and status in ('Entered','Matched','Variance','Paid')) then
    raise exception 'This vendor line already has a bill. Reject or correct it first.' using errcode = 'restrict_violation';
  end if;
  v_inr := round(p_amount * coalesce(p_fx, 1), 2);
  v_var := case when coalesce(l.buy_amount, 0) > 0 then round((v_inr - l.buy_amount) / l.buy_amount * 100, 2) else null end;
  v_status := case when v_var is not null and abs(v_var) > 10 then 'Variance' else 'Matched' end;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_line_id, vendor_name, bill_no, bill_date, amount, currency, fx_rate, amount_inr, variance_pct, status, created_by)
  values (l.tenant_id, l.ff_shipment_id, l.id, l.vendor_name, trim(p_bill_no), coalesce(p_bill_date, current_date), p_amount, p_currency, coalesce(p_fx, 1), v_inr, v_var, v_status, coalesce(v_me, 'Staff'))
  returning id into v_id;

  if v_status = 'Matched' then
    update public.ff_vendor_lines set billed_amount = v_inr, variance_flag = false where id = l.id;
  else
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (l.tenant_id, 'vendor_bill_variance', v_id::text, trim(p_bill_no),
            'Vendor bill ' || trim(p_bill_no) || ' differs from the buy rate by ' || v_var || '%', coalesce(v_me, 'Staff'), 'Pending',
            jsonb_build_object('vendorBillId', v_id, 'buy', l.buy_amount, 'billed', v_inr, 'variancePct', v_var))
    returning id into v_aid;
    update public.vendor_bills set approval_id = v_aid where id = v_id;
  end if;
  return v_id;
end $fn$;
revoke all on function public.enter_vendor_bill(uuid, text, date, numeric, text, numeric) from public, anon;
grant execute on function public.enter_vendor_bill(uuid, text, date, numeric, text, numeric) to authenticated;

create or replace function public.decide_vendor_bill_variance(p_bill uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path to 'public' as $fn$
declare b public.vendor_bills%rowtype; v_me text;
begin
  select * into b from public.vendor_bills where id = p_bill and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That bill does not exist.' using errcode = 'no_data_found'; end if;
  if b.status <> 'Variance' then raise exception 'That bill is not waiting for a decision.' using errcode = 'restrict_violation'; end if;
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = b.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can decide this.' using errcode = 'insufficient_privilege';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if lower(coalesce(v_me, '')) = lower(coalesce(b.created_by, '')) then raise exception 'You entered this bill; somebody else has to decide.' using errcode = 'restrict_violation'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject.' using errcode = 'restrict_violation'; end if;
  update public.vendor_bills set status = case when p_approve then 'Matched' else 'Rejected' end where id = b.id;
  if p_approve then update public.ff_vendor_lines set billed_amount = b.amount_inr, variance_flag = true where id = b.vendor_line_id; end if;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now(),
         reject_reason = case when p_approve then null else p_reason end where id = b.approval_id;
end $fn$;
revoke all on function public.decide_vendor_bill_variance(uuid, boolean, text) from public, anon;
grant execute on function public.decide_vendor_bill_variance(uuid, boolean, text) to authenticated;

create or replace function public.mark_vendor_bill_paid(p_bill uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if public.auth_role() not in ('admin','finance') then raise exception 'Only Finance or Admin can mark a vendor bill paid.' using errcode = 'insufficient_privilege'; end if;
  update public.vendor_bills set status = 'Paid', paid_at = now() where id = p_bill and tenant_id = public.auth_tenant_id() and status = 'Matched';
  if not found then raise exception 'Only a matched bill can be marked paid.' using errcode = 'restrict_violation'; end if;
end $fn$;
revoke all on function public.mark_vendor_bill_paid(uuid) from public, anon;
grant execute on function public.mark_vendor_bill_paid(uuid) to authenticated;

-- A shipment cannot move into financial close while a vendor line has no matched bill.
create or replace function public.guard_ff_financial_close() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare n int;
begin
  if new.stage in ('Financial Close', 'Closed') and old.stage is distinct from new.stage and old.stage is distinct from 'Closed' then
    select count(*) into n from public.ff_vendor_lines l where l.ff_shipment_id = new.id and coalesce(l.buy_amount, 0) > 0 and l.billed_amount is null;
    if n > 0 then
      raise exception '% vendor line(s) have no matched bill. Enter and match every vendor bill before financial close.', n using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end $fn$;
drop trigger if exists guard_ff_financial_close on public.ff_shipments;
create trigger guard_ff_financial_close before update of stage on public.ff_shipments for each row execute function public.guard_ff_financial_close();
revoke all on function public.guard_ff_financial_close() from public, anon, authenticated;

-------------------------------------------------------------- quotations
create table if not exists public.quotations (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default public.auth_tenant_id(),
  quote_no    text not null,
  customer_id uuid,
  customer_name text not null,
  mode        text not null default 'Sea FCL',
  origin      text,
  destination text,
  incoterm    text,
  commodity   text,
  valid_until date,
  status      text not null default 'Draft' check (status in ('Draft','Awaiting approval','Sent','Accepted','Expired','Converted','Rejected')),
  margin_pct  numeric,
  approval_id uuid,
  converted_ff uuid,
  notes       text,
  created_by  text,
  created_at  timestamptz not null default now(),
  unique (tenant_id, quote_no)
);
create table if not exists public.quotation_lines (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default public.auth_tenant_id(),
  quotation_id uuid not null references public.quotations(id) on delete cascade,
  kind         text not null check (kind in ('sell','cost')),
  description  text not null,
  vendor_name  text,
  vendor_role  text not null default 'Carrier' check (vendor_role in ('Carrier','Customs','Trucking','Warehousing','Insurance')),
  amount       numeric not null check (amount >= 0),
  currency     text not null default 'USD' check (currency in ('INR','USD'))
);
create table if not exists public.quotation_vendor_quotes (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default public.auth_tenant_id(),
  quotation_id uuid not null references public.quotations(id) on delete cascade,
  vendor_name  text not null,
  amount       numeric not null check (amount >= 0),
  currency     text not null default 'USD' check (currency in ('INR','USD')),
  valid_until  date,
  selected     boolean not null default false
);
do $$
declare t text;
begin
  foreach t in array array['quotations','quotation_lines','quotation_vendor_quotes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "read %1$s" on public.%1$I', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using (tenant_id = public.auth_tenant_id() and public.can_read_ff())', t);
    execute format('drop policy if exists "write %1$s" on public.%1$I', t);
    execute format('create policy "write %1$s" on public.%1$I for all to authenticated using (tenant_id = public.auth_tenant_id() and public.can_write_ff()) with check (tenant_id = public.auth_tenant_id() and public.can_write_ff())', t);
  end loop;
end $$;

-- Status and margin only change through the functions below.
create or replace function public.guard_quotation_status() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if current_setting('app.quotation_apply', true) = '1' or auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    new.status := 'Draft'; new.margin_pct := null; new.approval_id := null; new.converted_ff := null;
  elsif new.status is distinct from old.status or new.margin_pct is distinct from old.margin_pct
     or new.approval_id is distinct from old.approval_id or new.converted_ff is distinct from old.converted_ff then
    raise exception 'A quotation moves between statuses through Send, Accept and Convert, not by editing.' using errcode = 'restrict_violation';
  end if;
  return new;
end $fn$;
drop trigger if exists guard_quotation_status on public.quotations;
create trigger guard_quotation_status before insert or update on public.quotations for each row execute function public.guard_quotation_status();
revoke all on function public.guard_quotation_status() from public, anon, authenticated;

create or replace function public.new_quotation(p_customer_id uuid, p_customer_name text, p_mode text, p_origin text, p_destination text, p_valid_until date, p_incoterm text default null, p_commodity text default null)
returns uuid language plpgsql security definer set search_path to 'public' as $fn$
declare v_fy text := public.fy_code(); v_no text; v_id uuid; v_me text;
begin
  if not public.can_write_ff() then raise exception 'You cannot create a quotation.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_customer_name), '') = '' then raise exception 'Choose the customer.' using errcode = 'restrict_violation'; end if;
  v_no := 'RKSQ' || v_fy || lpad(public.next_document_number('rks_quotation', v_fy)::text, 6, '0');
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.quotations (tenant_id, quote_no, customer_id, customer_name, mode, origin, destination, incoterm, commodity, valid_until, created_by)
  values (public.auth_tenant_id(), v_no, p_customer_id, trim(p_customer_name), coalesce(p_mode, 'Sea FCL'), p_origin, p_destination, p_incoterm, p_commodity, p_valid_until, coalesce(v_me, 'Staff'))
  returning id into v_id;
  return v_id;
end $fn$;
revoke all on function public.new_quotation(uuid, text, text, text, text, date, text, text) from public, anon;
grant execute on function public.new_quotation(uuid, text, text, text, text, date, text, text) to authenticated;

-- Send: works out the margin; below the minimum it waits for approval.
create or replace function public.submit_quotation(p_id uuid) returns text
language plpgsql security definer set search_path to 'public' as $fn$
declare q public.quotations%rowtype; v_sell numeric; v_cost numeric; v_margin numeric; v_min numeric; v_me text; v_aid uuid; v_status text;
begin
  if not public.can_write_ff() then raise exception 'You cannot send a quotation.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if q.status <> 'Draft' then raise exception 'Only a draft quotation can be sent.' using errcode = 'restrict_violation'; end if;
  if q.valid_until is null or q.valid_until < current_date then raise exception 'Set a validity date that has not passed.' using errcode = 'restrict_violation'; end if;
  select coalesce(sum(amount) filter (where kind = 'sell'), 0), coalesce(sum(amount) filter (where kind = 'cost'), 0)
    into v_sell, v_cost from public.quotation_lines where quotation_id = q.id;
  if v_sell <= 0 then raise exception 'Add at least one sell line with an amount.' using errcode = 'restrict_violation'; end if;
  v_margin := round((v_sell - v_cost) / v_sell * 100, 2);
  v_min := coalesce((select (value #>> '{}')::numeric from public.security_settings where key = 'rks_min_margin_pct'), 10);
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.quotation_apply', '1', true);
  if v_margin < v_min then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (q.tenant_id, 'quotation_margin', q.id::text, q.quote_no, 'Quotation ' || q.quote_no || ' margin ' || v_margin || '% is below the ' || v_min || '% minimum',
            coalesce(v_me, 'Staff'), 'Pending', jsonb_build_object('quotationId', q.id, 'margin', v_margin, 'minimum', v_min))
    returning id into v_aid;
    update public.quotations set status = 'Awaiting approval', margin_pct = v_margin, approval_id = v_aid where id = q.id;
    v_status := 'Awaiting approval';
  else
    update public.quotations set status = 'Sent', margin_pct = v_margin where id = q.id;
    v_status := 'Sent';
  end if;
  perform set_config('app.quotation_apply', '', true);
  return v_status;
end $fn$;
revoke all on function public.submit_quotation(uuid) from public, anon;
grant execute on function public.submit_quotation(uuid) to authenticated;

create or replace function public.decide_quotation_margin(p_id uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare q public.quotations%rowtype; v_me text;
begin
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if q.status <> 'Awaiting approval' then raise exception 'That quotation is not waiting for approval.' using errcode = 'restrict_violation'; end if;
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = q.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can decide this.' using errcode = 'insufficient_privilege';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if lower(coalesce(v_me, '')) = lower(coalesce(q.created_by, '')) then raise exception 'You raised this quotation; somebody else has to approve the margin.' using errcode = 'restrict_violation'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required to reject.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set status = case when p_approve then 'Sent' else 'Rejected' end where id = q.id;
  perform set_config('app.quotation_apply', '', true);
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = coalesce(v_me, 'Admin'), decided_at = now(),
         reject_reason = case when p_approve then null else p_reason end where id = q.approval_id;
end $fn$;
revoke all on function public.decide_quotation_margin(uuid, boolean, text) from public, anon;
grant execute on function public.decide_quotation_margin(uuid, boolean, text) to authenticated;

create or replace function public.accept_quotation(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if not public.can_write_ff() then raise exception 'You cannot do this.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set status = 'Accepted'
   where id = p_id and tenant_id = public.auth_tenant_id() and status = 'Sent' and valid_until >= current_date;
  perform set_config('app.quotation_apply', '', true);
  if not found then raise exception 'Only a sent quotation that is still valid can be accepted.' using errcode = 'restrict_violation'; end if;
end $fn$;
revoke all on function public.accept_quotation(uuid) from public, anon;
grant execute on function public.accept_quotation(uuid) to authenticated;

-- Accepted quote -> a shipment with the parties, lane, sell and cost lines copied.
create or replace function public.convert_quotation(p_id uuid) returns text
language plpgsql security definer set search_path to 'public' as $fn$
declare q public.quotations%rowtype; v_fy text := public.fy_code(); v_ref text; v_ff uuid; v_sell numeric; n int;
begin
  if not public.can_write_ff() then raise exception 'You cannot convert a quotation.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if q.status <> 'Accepted' then raise exception 'Only an accepted quotation can be converted.' using errcode = 'restrict_violation'; end if;
  loop
    n := public.next_document_number('ff_shipment', v_fy);
    v_ref := 'RKSF' || v_fy || lpad(n::text, 6, '0');
    exit when not exists (select 1 from public.ff_shipments where ref = v_ref);
  end loop;
  select coalesce(sum(amount) filter (where kind = 'sell'), 0) into v_sell from public.quotation_lines where quotation_id = q.id;
  insert into public.ff_shipments (tenant_id, ref, mode, customer_id, customer_name, booking_party_id, origin, destination, incoterm, commodity, stage, sell_amount)
  values (q.tenant_id, v_ref, q.mode, q.customer_id::text, q.customer_name, q.customer_id, coalesce(q.origin, ''), coalesce(q.destination, ''), coalesce(q.incoterm, 'FOB'), q.commodity, 'Booking', v_sell)
  returning id into v_ff;
  insert into public.ff_vendor_lines (tenant_id, ff_shipment_id, role, vendor_name, buy_amount)
  select q.tenant_id, v_ff, l.vendor_role, l.vendor_name, l.amount from public.quotation_lines l where l.quotation_id = q.id and l.kind = 'cost';
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set status = 'Converted', converted_ff = v_ff where id = q.id;
  perform set_config('app.quotation_apply', '', true);
  return v_ref;
end $fn$;
revoke all on function public.convert_quotation(uuid) from public, anon;
grant execute on function public.convert_quotation(uuid) to authenticated;

-------------------------------------------------------------- rate cards
create table if not exists public.rate_cards (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null default public.auth_tenant_id(),
  side        text not null check (side in ('buy','sell')),
  vendor_name text,
  mode        text not null default 'Sea FCL',
  origin      text,
  destination text,
  equipment   text,
  charge_code text not null,
  rate        numeric not null check (rate >= 0),
  currency    text not null default 'USD' check (currency in ('INR','USD')),
  valid_from  date not null default current_date,
  valid_to    date,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table public.rate_cards enable row level security;
drop policy if exists "read rate cards" on public.rate_cards;
create policy "read rate cards" on public.rate_cards for select to authenticated using (tenant_id = public.auth_tenant_id() and public.can_read_ff());
drop policy if exists "write rate cards" on public.rate_cards;
create policy "write rate cards" on public.rate_cards for all to authenticated
  using (tenant_id = public.auth_tenant_id() and public.can_write_ff()) with check (tenant_id = public.auth_tenant_id() and public.can_write_ff());
