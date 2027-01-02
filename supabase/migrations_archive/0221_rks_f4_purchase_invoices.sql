-- 0221: F4 purchase invoices (brief RKS_F4_PURCHASE_INVOICES). NOT APPLIED: waits for Ameya's yes.
-- Built on the existing vendor_bills table (no second copy): a purchase invoice is a vendor_bills row with purchase = true and its own lines, upload and payments.
--  * Staff submit (upload required) and afterwards see only the status: a RESTRICTIVE policy hides purchase rows, their lines and payments from everyone but Admin and Finance.
--  * Admin approves or rejects (with a reason); only an approved bill counts toward cost. Approval is the only way a bill becomes "Approved".
--  * Finance or Admin records payments (UTR, date, amount); part payments keep a balance; a fully paid bill is locked.
--  * The upload cannot be changed once the bill is approved.
-- Not done here: the agent SOA does not read vendor_bills today (SOA lines come from booking rates, invoices and DD), so no SOA feed is added.

alter table public.vendor_bills alter column vendor_line_id drop not null;
alter table public.vendor_bills
  add column if not exists purchase boolean not null default false,
  add column if not exists vendor_agent_id uuid,
  add column if not exists upload_path text,
  add column if not exists vendor_invoice_no text,
  add column if not exists due_date date,
  add column if not exists sac_code text,
  add column if not exists gst_rate numeric,
  add column if not exists reject_reason text,
  add column if not exists approved_by uuid,
  add column if not exists approved_at timestamptz,
  add column if not exists submitted_by uuid,
  add column if not exists paid_inr numeric not null default 0,
  add column if not exists locked boolean not null default false;
alter table public.vendor_bills drop constraint if exists vendor_bills_status_check;
alter table public.vendor_bills add constraint vendor_bills_status_check check (status in ('Entered','Matched','Variance','Rejected','Paid','Waiting','Approved','Part paid'));

create table if not exists public.vendor_bill_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id(),
  bill_id uuid not null references public.vendor_bills(id) on delete cascade,
  line_no int not null,
  item_id uuid,
  item_name text not null,
  narration text,
  amount numeric not null check (amount > 0),
  currency text not null check (currency in ('INR','USD'))
);
create table if not exists public.purchase_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id(),
  bill_id uuid not null references public.vendor_bills(id),
  amount_inr numeric not null check (amount_inr > 0),
  utr text not null check (length(trim(utr)) > 0),
  paid_on date not null,
  paid_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.vendor_bill_lines enable row level security;
alter table public.purchase_payments enable row level security;
drop policy if exists "money roles read bill lines" on public.vendor_bill_lines;
create policy "money roles read bill lines" on public.vendor_bill_lines for select using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','finance'));
drop policy if exists "money roles read purchase payments" on public.purchase_payments;
create policy "money roles read purchase payments" on public.purchase_payments for select using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','finance'));
-- writes only through the functions below

drop policy if exists "purchase bills money roles only" on public.vendor_bills;
create policy "purchase bills money roles only" on public.vendor_bills as restrictive for select
  using (not purchase or public.auth_role() in ('admin','finance'));

-- what staff see: the status, never the amount
create or replace function public.purchase_invoice_status(p_ff uuid) returns table (id uuid, pi_no text, vendor_name text, status text, reject_reason text, created_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  select b.id, b.bill_no, b.vendor_name,
         case b.status when 'Waiting' then 'Waiting for Admin approval' when 'Rejected' then 'Rejected' when 'Paid' then 'Paid' else 'Approved' end,
         b.reject_reason, b.created_at
    from public.vendor_bills b
   where b.purchase and b.ff_shipment_id = p_ff and b.tenant_id = public.auth_tenant_id() and public.can_read_ff()
   order by b.created_at
$$;
revoke all on function public.purchase_invoice_status(uuid) from public, anon;
grant execute on function public.purchase_invoice_status(uuid) to authenticated;

create policy "ff-doc-files insert purchase finance" on storage.objects for insert
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = public.auth_tenant_id()::text and (storage.foldername(name))[2] = 'purchase' and public.auth_role() = 'finance');

create or replace function public.submit_purchase_invoice(p_ff uuid, p_vendor text, p_vendor_agent uuid, p_lines jsonb, p_path text) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare s public.ff_shipments%rowtype; v_id uuid; v_n int; v_no text; v_fy text := public.fy_code(); ln jsonb; i int := 0; v_tot numeric := 0; v_cur text; v_me text;
begin
  if public.auth_role() not in ('admin','ops','documentation','finance') then raise exception 'Your role cannot enter a purchase invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_path), '') = '' then raise exception 'Upload the vendor invoice (PDF or image) first.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_vendor), '') = '' then raise exception 'Choose the vendor.' using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one line.' using errcode = 'restrict_violation'; end if;
  v_n := public.next_document_number('rks_pi', v_fy);
  v_no := 'PI' || v_fy || lpad(v_n::text, 6, '0');
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_line_id, vendor_name, vendor_agent_id, bill_no, bill_date, amount, currency, fx_rate, amount_inr, status, purchase, upload_path, submitted_by, created_by)
  values (s.tenant_id, p_ff, null, trim(p_vendor), p_vendor_agent, v_no, current_date, 0, 'INR', 1, 0, 'Waiting', true, p_path, auth.uid(), coalesce(v_me, 'Staff'))
  returning id into v_id;
  for ln in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    v_cur := coalesce(nullif(ln ->> 'currency', ''), 'INR');
    if v_cur not in ('INR','USD') then raise exception 'Line %: currency must be INR or USD.', i using errcode = 'restrict_violation'; end if;
    if coalesce(nullif(ln ->> 'amount', '')::numeric, 0) <= 0 then raise exception 'Line %: enter the amount.', i using errcode = 'restrict_violation'; end if;
    insert into public.vendor_bill_lines (tenant_id, bill_id, line_no, item_id, item_name, narration, amount, currency)
    values (s.tenant_id, v_id, i, nullif(ln ->> 'item_id', '')::uuid, coalesce(nullif(trim(ln ->> 'item_name'), ''), 'Item'), nullif(trim(ln ->> 'narration'), ''), (ln ->> 'amount')::numeric, v_cur);
    v_tot := v_tot + (ln ->> 'amount')::numeric;
  end loop;
  update public.vendor_bills set amount = v_tot, currency = case when exists (select 1 from public.vendor_bill_lines where bill_id = v_id and currency = 'USD') then 'USD' else 'INR' end where id = v_id;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'vendor_bill_variance', v_id::text, s.ref, 'Purchase invoice ' || v_no || ' for ' || s.ref || ' · ' || trim(p_vendor), coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('vendorBillId', v_id, 'purchaseInvoice', true));
  perform public.audit_event('PURCHASE_INVOICE_SUBMITTED', 'vendor_bills', v_id, jsonb_build_object('pi_no', v_no, 'ff', p_ff));
  return v_id;
end $fn$;

-- Admin edits any detail (also adds SAC, GST, exchange rate, due date and the vendor's own invoice number); a paid bill is locked
create or replace function public.admin_edit_purchase_invoice(p_bill uuid, p_edit jsonb) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.vendor_bills%rowtype;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can edit a purchase invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.vendor_bills where id = p_bill and purchase and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if b.locked then raise exception 'A paid bill is locked.' using errcode = 'restrict_violation'; end if;
  update public.vendor_bills set
    vendor_invoice_no = case when p_edit ? 'vendor_invoice_no' then nullif(trim(p_edit ->> 'vendor_invoice_no'), '') else vendor_invoice_no end,
    due_date = case when p_edit ? 'due_date' then nullif(p_edit ->> 'due_date', '')::date else due_date end,
    sac_code = case when p_edit ? 'sac_code' then nullif(trim(p_edit ->> 'sac_code'), '') else sac_code end,
    gst_rate = case when p_edit ? 'gst_rate' then nullif(p_edit ->> 'gst_rate', '')::numeric else gst_rate end,
    fx_rate = case when p_edit ? 'fx_rate' and coalesce(nullif(p_edit ->> 'fx_rate', '')::numeric, 0) > 0 then (p_edit ->> 'fx_rate')::numeric else fx_rate end,
    bill_date = case when p_edit ? 'bill_date' then coalesce(nullif(p_edit ->> 'bill_date', '')::date, bill_date) else bill_date end
   where id = p_bill;
  perform public.audit_event('PURCHASE_INVOICE_EDITED', 'vendor_bills', p_bill, p_edit);
end $$;

create or replace function public.decide_purchase_invoice(p_bill uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.vendor_bills%rowtype; v_inr numeric;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can decide a purchase invoice.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.vendor_bills where id = p_bill and purchase and status = 'Waiting' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That purchase invoice is not waiting.' using errcode = 'no_data_found'; end if;
  if p_approve then
    if exists (select 1 from public.vendor_bill_lines where bill_id = p_bill and currency = 'USD') and coalesce(b.fx_rate, 1) <= 1 then
      raise exception 'Type the exchange rate (INR for 1 USD) before approving a bill with USD lines.' using errcode = 'restrict_violation';
    end if;
    select round(sum(case when currency = 'USD' then amount * b.fx_rate else amount end), 2) into v_inr from public.vendor_bill_lines where bill_id = p_bill;
    update public.vendor_bills set status = 'Approved', amount_inr = v_inr, approved_by = auth.uid(), approved_at = now() where id = p_bill;
    perform public.audit_event('PURCHASE_INVOICE_APPROVED', 'vendor_bills', p_bill, jsonb_build_object('amount_inr', v_inr));
  else
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason for the rejection.' using errcode = 'restrict_violation'; end if;
    update public.vendor_bills set status = 'Rejected', reject_reason = trim(p_reason) where id = p_bill;
    if b.submitted_by is not null then perform public.notify_user(b.tenant_id, b.submitted_by, 'request_decided', 'Purchase invoice rejected', b.bill_no || ' · ' || trim(p_reason), '/freight'); end if;
    perform public.audit_event('PURCHASE_INVOICE_REJECTED', 'vendor_bills', p_bill, jsonb_build_object('reason', trim(p_reason)));
  end if;
end $$;

-- the upload is fixed once the bill is approved
create or replace function public.set_purchase_upload(p_bill uuid, p_path text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.vendor_bills%rowtype;
begin
  select * into b from public.vendor_bills where id = p_bill and purchase and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if b.status not in ('Waiting','Rejected') then raise exception 'This bill is approved, so its upload cannot be replaced. Raise a new purchase invoice or a vendor credit note.' using errcode = 'restrict_violation'; end if;
  if public.auth_role() <> 'admin' and b.submitted_by is distinct from auth.uid() then raise exception 'Only the person who entered the bill can replace its upload.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_path), '') = '' then raise exception 'Upload the vendor invoice.' using errcode = 'restrict_violation'; end if;
  update public.vendor_bills set upload_path = p_path, status = 'Waiting', reject_reason = null where id = p_bill;
end $$;

create or replace function public.record_purchase_payment(p_bill uuid, p_amount_inr numeric, p_utr text, p_paid_on date) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.vendor_bills%rowtype; v_paid numeric;
begin
  if public.auth_role() not in ('admin','finance') then raise exception 'Only Accounts or an Admin can mark a bill paid.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.vendor_bills where id = p_bill and purchase and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if b.status not in ('Approved','Part paid') or b.locked then raise exception 'Only an approved, unpaid bill can be paid.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_amount_inr, 0) <= 0 then raise exception 'Enter the amount paid.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_utr), '') = '' then raise exception 'Enter the UTR.' using errcode = 'restrict_violation'; end if;
  if p_paid_on is null or p_paid_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Enter the payment date (not in the future).' using errcode = 'restrict_violation'; end if;
  if b.paid_inr + p_amount_inr > b.amount_inr + 0.005 then raise exception 'That is more than the balance (%).', round(b.amount_inr - b.paid_inr, 2) using errcode = 'restrict_violation'; end if;
  insert into public.purchase_payments (tenant_id, bill_id, amount_inr, utr, paid_on) values (b.tenant_id, p_bill, p_amount_inr, trim(p_utr), p_paid_on);
  v_paid := b.paid_inr + p_amount_inr;
  update public.vendor_bills set paid_inr = v_paid, status = case when v_paid >= amount_inr - 0.005 then 'Paid' else 'Part paid' end, locked = v_paid >= amount_inr - 0.005,
         paid_at = case when v_paid >= amount_inr - 0.005 then now() else paid_at end where id = p_bill;
  perform public.audit_event('PURCHASE_INVOICE_PAYMENT', 'vendor_bills', p_bill, jsonb_build_object('amount_inr', p_amount_inr, 'utr', trim(p_utr), 'paid_on', p_paid_on));
end $$;

-- Payables: approved bills with a balance, for Admin and Accounts; test bookings left out
create or replace function public.payables_list() returns table (id uuid, pi_no text, vendor_name text, vendor_invoice_no text, booking_ref text, ff_shipment_id uuid, due_date date, amount_inr numeric, paid_inr numeric, balance numeric, status text)
language sql stable security definer set search_path to 'public' as $$
  select b.id, b.bill_no, b.vendor_name, b.vendor_invoice_no, f.ref, b.ff_shipment_id, b.due_date, b.amount_inr, b.paid_inr, b.amount_inr - b.paid_inr, b.status
    from public.vendor_bills b join public.ff_shipments f on f.id = b.ff_shipment_id
   where b.purchase and b.status in ('Approved','Part paid') and b.tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','finance')
     and not coalesce(f.is_test, false)
   order by coalesce(b.due_date, b.bill_date), b.bill_no
$$;
revoke all on function public.payables_list() from public, anon;
grant execute on function public.payables_list() to authenticated;

revoke all on function public.submit_purchase_invoice(uuid, text, uuid, jsonb, text), public.admin_edit_purchase_invoice(uuid, jsonb), public.decide_purchase_invoice(uuid, boolean, text),
  public.set_purchase_upload(uuid, text), public.record_purchase_payment(uuid, numeric, text, date) from public, anon;
grant execute on function public.submit_purchase_invoice(uuid, text, uuid, jsonb, text), public.admin_edit_purchase_invoice(uuid, jsonb), public.decide_purchase_invoice(uuid, boolean, text),
  public.set_purchase_upload(uuid, text), public.record_purchase_payment(uuid, numeric, text, date) to authenticated;
