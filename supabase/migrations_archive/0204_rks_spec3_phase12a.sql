-- Phase 12a (RKS): receipts and ageing (E1.5), free-day and detention tracker (E1.8), quotations (I1), job-file next-action owner (E1.1).
-- Written by DEV. NOT applied until Ameya says yes in the DEV chat.

------------------------------------------------------------ 1. receipts (E1.5, D4.2, D4.7)
create table if not exists public.invoice_receipts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  invoice_id uuid not null references public.invoices(id),
  received_on date not null,
  amount numeric(14,2) not null default 0 check (amount >= 0),
  currency text not null,
  mode text not null check (mode in ('Bank transfer','Cheque','Cash','UPI','Other')),
  reference text,
  tds_amount numeric(14,2) not null default 0 check (tds_amount >= 0),
  tds_cert_ref text,
  proof_path text,
  proof_name text,
  note text,
  is_test boolean not null default false,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by_name text,
  void_reason text,
  check (amount + tds_amount > 0)
);
create index if not exists invoice_receipts_inv_idx on public.invoice_receipts (invoice_id);
alter table public.invoice_receipts enable row level security;
-- Read only for Admin, Finance and Management. There is no write rule: receipts are written by the functions below and nowhere else.
drop policy if exists "read receipts" on public.invoice_receipts;
create policy "read receipts" on public.invoice_receipts for select using (tenant_id = public.auth_tenant_id() and public.can_read_accounts());
drop trigger if exists invoice_receipts_audit on public.invoice_receipts;
create trigger invoice_receipts_audit after insert or update or delete on public.invoice_receipts for each row execute function public.audit_row_change();

-- what has been settled (cash plus TDS) and what is still owed; internal helpers, not callable from the browser
create or replace function public._invoice_settled(p_inv uuid) returns numeric language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(amount + tds_amount), 0) from public.invoice_receipts where invoice_id = p_inv and voided_at is null
$$;
create or replace function public._invoice_balance(p_inv uuid) returns numeric language sql stable security definer set search_path to 'public' as $$
  select round(coalesce(i.grand_total, i.total_inr, 0) - public._invoice_settled(i.id), 2) from public.invoices i where i.id = p_inv
$$;
revoke all on function public._invoice_settled(uuid), public._invoice_balance(uuid) from public, anon, authenticated;

create or replace function public.invoice_balances(p_ids uuid[]) returns table (invoice_id uuid, total numeric, received numeric, tds numeric, balance numeric)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.can_read_invoices() then return; end if;
  return query
    select i.id, coalesce(i.grand_total, i.total_inr, 0),
           coalesce((select sum(r.amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null), 0),
           coalesce((select sum(r.tds_amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null), 0),
           public._invoice_balance(i.id)
      from public.invoices i where i.id = any (p_ids) and i.tenant_id = public.auth_tenant_id();
end $$;
revoke all on function public.invoice_balances(uuid[]) from public, anon;
grant execute on function public.invoice_balances(uuid[]) to authenticated;

create or replace function public.record_receipt(p_invoice uuid, p_on date, p_amount numeric, p_mode text, p_reference text, p_tds numeric, p_tds_cert text, p_proof_path text, p_proof_name text, p_note text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_me text; v_total numeric; v_settled numeric; v_cash numeric := coalesce(p_amount, 0); v_tds numeric := coalesce(p_tds, 0); v_bal numeric; v_id uuid;
begin
  if not public.can_write_accounts() then raise exception 'Only Finance and Admin record receipts.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() for update;
  if not found or i.deleted_at is not null then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if i.type <> 'AR' or i.doc_kind <> 'Tax Invoice' then raise exception 'Receipts are recorded against Tax Invoices only.' using errcode = 'restrict_violation'; end if;
  if coalesce(i.status, '') in ('Cancelled', 'Void', 'Draft') then raise exception 'A draft or cancelled invoice cannot take a receipt.' using errcode = 'restrict_violation'; end if;
  if p_on is null or p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The receipt date cannot be in the future.' using errcode = 'restrict_violation'; end if;
  if p_on < i.invoice_date then raise exception 'The receipt date cannot be before the invoice date.' using errcode = 'restrict_violation'; end if;
  if v_cash < 0 or v_tds < 0 or v_cash + v_tds <= 0 then raise exception 'Enter an amount received, or a TDS amount, above zero.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_mode, '') not in ('Bank transfer', 'Cheque', 'Cash', 'UPI', 'Other') then raise exception 'Choose how it was paid.' using errcode = 'restrict_violation'; end if;
  if p_mode <> 'Cash' and v_cash > 0 and coalesce(trim(p_reference), '') = '' then raise exception 'Enter the payment reference (UTR or cheque number).' using errcode = 'restrict_violation'; end if;
  if p_proof_path is not null and (split_part(p_proof_path, '/', 1) <> i.tenant_id::text or split_part(p_proof_path, '/', 2) <> 'receipts') then raise exception 'The proof file is not in the receipts folder.' using errcode = 'restrict_violation'; end if;
  v_total := coalesce(i.grand_total, i.total_inr, 0);
  v_settled := public._invoice_settled(i.id);
  if v_settled + v_cash + v_tds > v_total + 0.005 then raise exception 'That is more than the balance due (%).', to_char(v_total - v_settled, 'FM999999990.00') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, reference, tds_amount, tds_cert_ref, proof_path, proof_name, note, is_test, created_by_name)
  values (i.tenant_id, i.id, p_on, v_cash, i.currency, p_mode, nullif(trim(p_reference), ''), v_tds, nullif(trim(p_tds_cert), ''), p_proof_path, p_proof_name, nullif(trim(p_note), ''), coalesce(i.is_test, false), coalesce(v_me, 'Finance'))
  returning id into v_id;
  v_bal := public._invoice_balance(i.id);
  if v_bal <= 0.005 then
    update public.invoices set paid_at = now(), status = 'Paid', paid_marked_by = coalesce(v_me, 'Finance'), paid_approved_by = coalesce(v_me, 'Finance'), paid_reference = nullif(trim(p_reference), ''),
           paid_amount = (select sum(r.amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null)
     where id = i.id;
  end if;
  return jsonb_build_object('receipt', v_id, 'balance', v_bal, 'paid', v_bal <= 0.005);
end $$;
revoke all on function public.record_receipt(uuid, date, numeric, text, text, numeric, text, text, text, text) from public, anon;
grant execute on function public.record_receipt(uuid, date, numeric, text, text, numeric, text, text, text, text) to authenticated;

create or replace function public.void_receipt(p_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare r public.invoice_receipts%rowtype; v_me text; v_bal numeric;
begin
  if not public.is_admin() then raise exception 'Only an Admin can void a receipt.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  select * into r from public.invoice_receipts where id = p_id and tenant_id = public.auth_tenant_id() and voided_at is null for update;
  if not found then raise exception 'That receipt does not exist or is already voided.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.invoice_receipts set voided_at = now(), voided_by_name = coalesce(v_me, 'Admin'), void_reason = trim(p_reason) where id = r.id;
  v_bal := public._invoice_balance(r.invoice_id);
  if v_bal > 0.005 then
    update public.invoices set paid_at = null, status = 'Approved', paid_amount = nullif((select sum(x.amount) from public.invoice_receipts x where x.invoice_id = r.invoice_id and x.voided_at is null), 0)
     where id = r.invoice_id and status = 'Paid' and doc_kind = 'Tax Invoice' and exists (select 1 from public.invoice_receipts y where y.invoice_id = r.invoice_id);
  end if;
  return jsonb_build_object('balance', v_bal);
end $$;
revoke all on function public.void_receipt(uuid, text) from public, anon;
grant execute on function public.void_receipt(uuid, text) to authenticated;

-- ageing: one row per open Tax Invoice with its balance, days past due and bucket (Not due, 0-30, 31-60, 61-90, 90+ days past the due date)
create or replace function public.receivables_ageing(p_include_test boolean default false) returns table (
  invoice_id uuid, invoice_ref text, party_id uuid, party_name text, currency text, invoice_date date, due_date date, total numeric, settled numeric, balance numeric,
  days_past_due integer, bucket text, ff_shipment_id uuid, booking_ref text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.can_read_accounts() then return; end if;
  return query
    select x.id, x.ref, x.party_id, x.party_name, x.currency, x.invoice_date, x.due_date, x.total, x.settled, x.total - x.settled, x.d,
           case when x.d <= 0 then 'Not due' when x.d <= 30 then '0-30' when x.d <= 60 then '31-60' when x.d <= 90 then '61-90' else '90+' end,
           x.ff_shipment_id, x.booking_ref
      from (select i.id, coalesce(i.erp_ref, i.invoice_no) ref, i.party_id, i.party_name, i.currency, i.invoice_date, i.due_date, i.ff_shipment_id, s.ref booking_ref,
                   coalesce(i.grand_total, i.total_inr, 0) total, public._invoice_settled(i.id) settled,
                   v_today - coalesce(i.due_date, i.invoice_date) d
              from public.invoices i left join public.ff_shipments s on s.id = i.ff_shipment_id
             where i.tenant_id = public.auth_tenant_id() and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null
               and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and (p_include_test or not coalesce(i.is_test, false))) x
     where x.total - x.settled > 0.005
     order by x.d desc, x.party_name;
end $$;
revoke all on function public.receivables_ageing(boolean) from public, anon;
grant execute on function public.receivables_ageing(boolean) to authenticated;

-- the overdue warning (I2) now counts only what is still owed
create or replace function public.customer_overdue(p_party uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('count', count(*), 'amount', coalesce(sum(public._invoice_balance(i.id)), 0), 'invoices', coalesce(string_agg(coalesce(i.erp_ref, i.invoice_no), ', '), ''))
    from public.invoices i
   where i.party_id = p_party and i.tenant_id = public.auth_tenant_id() and i.doc_kind = 'Tax Invoice'
     and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')
     and public._invoice_balance(i.id) > 0.005
     and i.due_date is not null and i.due_date < (now() at time zone 'Asia/Kolkata')::date
$$;

-- reminder emails (queued only; the sender is off) list the balance, not the full invoice
create or replace function public.overdue_reminder_run() returns integer language plpgsql security definer set search_path to 'public' as $$
declare r record; n integer := 0; v_to text;
begin
  if not public._setting_on('overdue_emails') then return 0; end if;
  select trim(both '"' from value::text) into v_to from public.security_settings where key = 'accounts_email';
  if coalesce(v_to, '') = '' then return 0; end if;
  for r in select i.tenant_id, i.id, coalesce(i.erp_ref, i.invoice_no) num, i.party_name, i.currency, public._invoice_balance(i.id) bal, (current_date - i.due_date) d
             from public.invoices i where public.is_rks_tenant(i.tenant_id) and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and public._invoice_balance(i.id) > 0.005 and coalesce(i.status, '') <> 'Cancelled' and (current_date - i.due_date) in (1, 7, 15) loop
    insert into public.email_queue (tenant_id, kind, to_address, subject, body, dedupe_key)
    values (r.tenant_id, 'overdue_reminder', v_to, 'Overdue ' || r.d || ' days: ' || r.num, r.party_name || ' owes ' || r.currency || ' ' || r.bal || ' on ' || r.num || '. For Accounts only; nothing is sent to the customer.', 'overdue-' || r.id || '-' || r.d)
    on conflict do nothing;
    n := n + 1;
  end loop;
  return n;
end $$;

-- storage: receipt proofs live in <company>/receipts/, written by Finance and Admin, read by Admin, Finance and Management only
create policy "receipts files insert" on storage.objects for insert
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'receipts' and (select public.auth_role()) in ('admin', 'finance'));
create policy "receipts files read only accounts" on storage.objects as restrictive for select
  using (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'receipts' or (select public.auth_role()) in ('admin', 'finance', 'management'));
create policy "receipts files write only finance" on storage.objects as restrictive for insert
  with check (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'receipts' or (select public.auth_role()) in ('admin', 'finance'));
-- quote proofs (the email or PDF that was sent) live in <company>/quotes/, written by anyone who can write quotes
create policy "quote files insert" on storage.objects for insert
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'quotes' and (select public.can_write_ff()));

------------------------------------------------------------ 2. free-day and detention tracker (E1.8)
create table if not exists public.line_detention_slabs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  line_name text not null,
  size text not null default 'ALL' check (size in ('ALL', '20', '40')),
  from_day integer not null check (from_day >= 1),
  to_day integer check (to_day is null or to_day >= from_day),
  rate numeric(12,2) not null check (rate >= 0),
  currency text not null default 'USD' check (currency in ('USD', 'INR')),
  created_at timestamptz not null default now()
);
alter table public.line_detention_slabs enable row level security;
drop policy if exists "read detention slabs" on public.line_detention_slabs;
create policy "read detention slabs" on public.line_detention_slabs for select using (tenant_id = public.auth_tenant_id() and public.can_read_ff());
drop policy if exists "write detention slabs" on public.line_detention_slabs;
create policy "write detention slabs" on public.line_detention_slabs for all
  using (tenant_id = public.auth_tenant_id() and public.is_admin()) with check (tenant_id = public.auth_tenant_id() and public.is_admin());
drop trigger if exists line_detention_slabs_audit on public.line_detention_slabs;
create trigger line_detention_slabs_audit after insert or update or delete on public.line_detention_slabs for each row execute function public.audit_row_change();

-- one row per import container. The clock is the booking's (Containers discharged to Empty container returned), as in ff_free_days.
create or replace function public._detention_rows(p_tenant uuid, p_test boolean default false) returns table (
  ff_id uuid, ref text, customer text, line_name text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date,
  days_used integer, days_left integer, over_days integer, expected numeric, currency text, risk text, risk_rank integer)
language sql stable security definer set search_path to 'public' as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date d),
  base as (
    select f.id, f.ref, f.customer_name, f.line_name, f.free_days, c.container_no, c.size_type,
           (select max(t.done_on) from public.ff_lifecycle_ticks t where t.ff_shipment_id = f.id and t.unticked_at is null and not t.skipped and t.step_name = 'Containers discharged') dis,
           (select max(t.done_on) from public.ff_lifecycle_ticks t where t.ff_shipment_id = f.id and t.unticked_at is null and not t.skipped and t.step_name = 'Empty container returned') ret
      from public.ff_shipments f left join public.ff_containers c on c.ff_shipment_id = f.id
     where f.tenant_id = p_tenant and f.booking_type = 'Import' and f.deleted_at is null and (p_test or not coalesce(f.is_test, false))
       and f.mode in ('Sea FCL') and coalesce(f.workflow_status, '') not in ('Cancelled')
  ),
  calc as (
    select b.*, case when b.dis is null then null else coalesce(b.ret, (select d from today)) - b.dis end used from base b
  ),
  calc2 as (
    select c.*, case when c.used is null or c.free_days is null then null else c.free_days - c.used end lft,
           case when c.used is null or c.free_days is null then 0 else greatest(0, c.used - c.free_days) end ovr from calc c
  )
  select c.id, c.ref, c.customer_name, c.line_name, c.container_no, c.size_type, c.dis, c.ret, c.free_days, case when c.dis is null or c.free_days is null then null else c.dis + c.free_days end,
         c.used, c.lft, c.ovr,
         case when c.ovr > 0 and exists (select 1 from public.line_detention_slabs s where s.tenant_id = p_tenant and lower(trim(s.line_name)) = lower(trim(coalesce(c.line_name, ''))))
              then (select coalesce(sum(s.rate), 0) from generate_series(1, least(c.ovr, 3650)) g(n)
                     join public.line_detention_slabs s on s.tenant_id = p_tenant and lower(trim(s.line_name)) = lower(trim(coalesce(c.line_name, '')))
                      and g.n between s.from_day and coalesce(s.to_day, 100000)
                      and (s.size = 'ALL' or (s.size = '20' and coalesce(c.size_type, '') like '20%') or (s.size = '40' and coalesce(c.size_type, '') like '40%')))
              else null end,
         (select s2.currency from public.line_detention_slabs s2 where s2.tenant_id = p_tenant and lower(trim(s2.line_name)) = lower(trim(coalesce(c.line_name, ''))) order by s2.from_day limit 1),
         case when c.ret is not null then 'Returned' when c.dis is null then 'Not started' when c.free_days is null then 'No free days set' when c.lft < 0 then 'Over free time'
              when c.lft <= 1 then 'Ends within 1 day' when c.lft <= 3 then 'Ends within 3 days' else 'Running' end,
         case when c.ret is not null then 7 when c.dis is null then 6 when c.free_days is null then 5 when c.lft < 0 then 1 when c.lft <= 1 then 2 when c.lft <= 3 then 3 else 4 end
    from calc2 c
$$;
revoke all on function public._detention_rows(uuid, boolean) from public, anon, authenticated;

create or replace function public.rks_detention_tracker(p_include_test boolean default false) returns table (
  ff_id uuid, ref text, customer text, line_name text, container_no text, size_type text, discharged_on date, returned_on date, free_days integer, free_ends_on date,
  days_used integer, days_left integer, over_days integer, expected numeric, currency text, risk text, risk_rank integer)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.can_read_ff() or not public.is_rks_tenant(public.auth_tenant_id()) then return; end if;
  return query select * from public._detention_rows(public.auth_tenant_id(), p_include_test) r order by r.risk_rank, r.days_left nulls last, r.over_days desc, r.ref, r.container_no;
end $$;
revoke all on function public.rks_detention_tracker(boolean) from public, anon;
grant execute on function public.rks_detention_tracker(boolean) to authenticated;

------------------------------------------------------------ 3. job file: who owns each lifecycle step (E1.1)
alter table public.lifecycle_steps add column if not exists owner_role text;
update public.lifecycle_steps set owner_role = case
  when name ~* '(invoice|costing|paid)' then 'Finance'
  when name ~* '(HBL|MBL|BL |pre-alert|arrival notice|CAN |job order|DO |IGM|shipping instruction|shipping bill|AWB|bill of entry|customs|ETA confirmed|SI )' then 'Documentation'
  else 'Operations' end
 where owner_role is null;

------------------------------------------------------------ 4. quotations (I1)
alter table public.quotations
  add column if not exists payment_terms text,
  add column if not exists free_days integer check (free_days is null or free_days >= 0),
  add column if not exists detention_terms text,
  add column if not exists proof_path text,
  add column if not exists proof_name text,
  add column if not exists lost_reason text,
  add column if not exists lost_at timestamptz;
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'public.quotations'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%status%' loop
    execute format('alter table public.quotations drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.quotations add constraint quotations_status_check
  check (status in ('Draft', 'Awaiting approval', 'Sent', 'Accepted', 'Expired', 'Converted', 'Rejected', 'Lost'));
alter table public.ff_shipments add column if not exists quotation_id uuid references public.quotations(id), add column if not exists quote_no text,
  add column if not exists payment_terms text, add column if not exists detention_terms text;
-- RKS quotes: Sea FCL, Sea LCL, Air and Road. Multimodal is removed.
update public.option_lists set active = false where list_key = 'quotation_modes' and value = 'Multimodal' and public.is_rks_tenant(tenant_id);

-- an issued quote's terms do not change by editing; only a Draft is editable (status moves through the functions)
create or replace function public.guard_quotation_edit() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if current_setting('app.quotation_apply', true) = '1' or auth.uid() is null then return new; end if;
  if old.status <> 'Draft' and (new.customer_name, new.customer_id, new.mode, new.origin, new.destination, new.incoterm, new.commodity, new.valid_until, new.payment_terms, new.free_days, new.detention_terms)
     is distinct from (old.customer_name, old.customer_id, old.mode, old.origin, old.destination, old.incoterm, old.commodity, old.valid_until, old.payment_terms, old.free_days, old.detention_terms) then
    raise exception 'Only a draft quotation can be edited.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
drop trigger if exists zy_guard_quotation_edit on public.quotations;
create trigger zy_guard_quotation_edit before update on public.quotations for each row execute function public.guard_quotation_edit();

drop function if exists public.new_quotation(uuid, text, text, text, text, date, text, text);
create or replace function public.new_quotation(p_customer_id uuid, p_customer_name text, p_mode text, p_origin text, p_destination text, p_valid_until date, p_incoterm text default null, p_commodity text default null,
  p_payment_terms text default null, p_free_days integer default null, p_detention_terms text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_fy text := public.fy_code(); v_no text; v_id uuid; v_me text; v_status text;
begin
  if not public.can_write_ff() then raise exception 'You cannot create a quotation.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_customer_name), '') = '' then raise exception 'Choose the customer.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_mode, 'Sea FCL') not in ('Sea FCL', 'Sea LCL', 'Air', 'Road') then raise exception 'The mode must be Sea FCL, Sea LCL, Air or Road.' using errcode = 'restrict_violation'; end if;
  if p_customer_id is not null then
    select lower(coalesce(status, '')) into v_status from public.parties where id = p_customer_id;
    if v_status = 'blacklisted' then raise exception '% is blacklisted. A blacklisted customer cannot get a quotation.', trim(p_customer_name) using errcode = 'restrict_violation'; end if;
  end if;
  v_no := 'RKSQ' || v_fy || lpad(public.next_document_number('rks_quotation', v_fy)::text, 6, '0');
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.quotations (tenant_id, quote_no, customer_id, customer_name, mode, origin, destination, incoterm, commodity, valid_until, payment_terms, free_days, detention_terms, created_by)
  values (public.auth_tenant_id(), v_no, p_customer_id, trim(p_customer_name), coalesce(p_mode, 'Sea FCL'), p_origin, p_destination, p_incoterm, p_commodity, p_valid_until, nullif(trim(p_payment_terms), ''), p_free_days, nullif(trim(p_detention_terms), ''), coalesce(v_me, 'Staff'))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.new_quotation(uuid, text, text, text, text, date, text, text, text, integer, text) from public, anon;
grant execute on function public.new_quotation(uuid, text, text, text, text, date, text, text, text, integer, text) to authenticated;

-- only a loss-making quote (margin below zero) waits for approval; every other quote is sent straight away
create or replace function public.submit_quotation(p_id uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare q public.quotations%rowtype; v_sell numeric; v_cost numeric; v_margin numeric; v_me text; v_aid uuid; v_status text;
begin
  if not public.can_write_ff() then raise exception 'You cannot send a quotation.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if q.status <> 'Draft' then raise exception 'Only a draft quotation can be sent.' using errcode = 'restrict_violation'; end if;
  if q.valid_until is null or q.valid_until < current_date then raise exception 'Set a validity date that has not passed.' using errcode = 'restrict_violation'; end if;
  select coalesce(sum(amount) filter (where kind = 'sell'), 0), coalesce(sum(amount) filter (where kind = 'cost'), 0) into v_sell, v_cost from public.quotation_lines where quotation_id = q.id;
  if v_sell <= 0 then raise exception 'Add at least one sell line with an amount.' using errcode = 'restrict_violation'; end if;
  v_margin := round((v_sell - v_cost) / v_sell * 100, 2);
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.quotation_apply', '1', true);
  if v_margin < 0 then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
    values (q.tenant_id, 'quotation_margin', q.id::text, q.quote_no, 'Quotation ' || q.quote_no || ' is loss-making (margin ' || v_margin || '%)', coalesce(v_me, 'Staff'), 'Pending',
            jsonb_build_object('quotationId', q.id, 'margin', v_margin))
    returning id into v_aid;
    update public.quotations set status = 'Awaiting approval', margin_pct = v_margin, approval_id = v_aid where id = q.id;
    v_status := 'Awaiting approval';
  else
    update public.quotations set status = 'Sent', margin_pct = v_margin where id = q.id;
    v_status := 'Sent';
  end if;
  perform set_config('app.quotation_apply', '', true);
  return v_status;
end $$;

-- moves a quote past its valid-till date to Expired. Called by the daily job and whenever the list or Home opens; safe to run any time.
create or replace function public.expire_quotations() returns integer language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  perform set_config('app.quotation_apply', '1', true);
  update public.approvals a set status = 'Rejected', decided_by = 'system', decided_at = now(), reject_reason = 'The quotation expired'
   where a.entity_type = 'quotation_margin' and a.status = 'Pending' and a.entity_id in (select q.id::text from public.quotations q where q.status = 'Awaiting approval' and q.valid_until < (now() at time zone 'Asia/Kolkata')::date);
  update public.quotations set status = 'Expired' where status in ('Draft', 'Sent', 'Awaiting approval') and valid_until < (now() at time zone 'Asia/Kolkata')::date;
  get diagnostics n = row_count;
  perform set_config('app.quotation_apply', '', true);
  return n;
end $$;
revoke all on function public.expire_quotations() from public, anon;
grant execute on function public.expire_quotations() to authenticated;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'expire-quotations';
    perform cron.schedule('expire-quotations', '40 18 * * *', 'select public.expire_quotations()');
  end if;
end $$;

create or replace function public.mark_quotation_lost(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare n integer;
begin
  if not public.can_write_ff() then raise exception 'You cannot do this.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Say why the quotation was lost.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set status = 'Lost', lost_reason = trim(p_reason), lost_at = now()
   where id = p_id and tenant_id = public.auth_tenant_id() and status in ('Draft', 'Awaiting approval', 'Sent', 'Accepted', 'Expired');
  get diagnostics n = row_count;
  perform set_config('app.quotation_apply', '', true);
  if n = 0 then raise exception 'That quotation cannot be marked lost.' using errcode = 'restrict_violation'; end if;
end $$;
revoke all on function public.mark_quotation_lost(uuid, text) from public, anon;
grant execute on function public.mark_quotation_lost(uuid, text) to authenticated;

create or replace function public.attach_quotation_proof(p_id uuid, p_path text, p_name text) returns void language plpgsql security definer set search_path to 'public' as $$
declare q public.quotations%rowtype;
begin
  if not public.can_write_ff() then raise exception 'You cannot do this.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if split_part(p_path, '/', 1) <> q.tenant_id::text or split_part(p_path, '/', 2) <> 'quotes' then raise exception 'The proof file is not in the quotes folder.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set proof_path = p_path, proof_name = p_name where id = q.id;
  perform set_config('app.quotation_apply', '', true);
end $$;
revoke all on function public.attach_quotation_proof(uuid, text, text) from public, anon;
grant execute on function public.attach_quotation_proof(uuid, text, text) to authenticated;

-- Create booking from quote: copies the customer, lane, Incoterm, commodity, payment terms, free days and detention terms, the cost lines as vendor lines, and links the two
create or replace function public.convert_quotation(p_id uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare q public.quotations%rowtype; v_fy text := public.fy_code(); v_ref text; v_ff uuid; v_sell numeric; n int;
begin
  if not public.can_write_ff() then raise exception 'You cannot convert a quotation.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quotations where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That quotation does not exist.' using errcode = 'no_data_found'; end if;
  if q.status <> 'Accepted' then raise exception 'Only an accepted quotation can be made into a booking.' using errcode = 'restrict_violation'; end if;
  if q.mode not in ('Sea FCL', 'Sea LCL', 'Air') then raise exception 'A % quotation cannot become a booking yet: bookings are Sea FCL, Sea LCL or Air.', q.mode using errcode = 'restrict_violation'; end if;
  loop
    n := public.next_document_number('ff_shipment', v_fy);
    v_ref := 'RKSF' || v_fy || lpad(n::text, 6, '0');
    exit when not exists (select 1 from public.ff_shipments where ref = v_ref);
  end loop;
  select coalesce(sum(amount) filter (where kind = 'sell'), 0) into v_sell from public.quotation_lines where quotation_id = q.id;
  perform set_config('app.allow_incomplete_booking', '1', true);
  insert into public.ff_shipments (tenant_id, ref, mode, customer_id, customer_name, booking_party_id, origin, destination, incoterm, commodity, stage, sell_amount, free_days, payment_terms, detention_terms, quotation_id, quote_no)
  values (q.tenant_id, v_ref, q.mode, q.customer_id::text, q.customer_name, q.customer_id, coalesce(q.origin, ''), coalesce(q.destination, ''), coalesce(q.incoterm, 'FOB'), q.commodity, 'Booking', v_sell, q.free_days, q.payment_terms, q.detention_terms, q.id, q.quote_no)
  returning id into v_ff;
  perform set_config('app.allow_incomplete_booking', '', true);
  insert into public.ff_vendor_lines (tenant_id, ff_shipment_id, role, vendor_name, buy_amount)
  select q.tenant_id, v_ff, l.vendor_role, l.vendor_name, l.amount from public.quotation_lines l where l.quotation_id = q.id and l.kind = 'cost';
  perform set_config('app.quotation_apply', '1', true);
  update public.quotations set status = 'Converted', converted_ff = v_ff where id = q.id;
  perform set_config('app.quotation_apply', '', true);
  return v_ref;
end $$;

------------------------------------------------------------ 5. alerts follow the tracker and the balance (replaces rks_alerts from 0202)
create or replace function public.rks_alerts() returns table (kind text, severity text, title text, body text, link text, ref_key text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_admin boolean; v_fin boolean; v_ops boolean;
begin
  if v_ten is null or auth.uid() is null or not public.is_rks_tenant(v_ten) then return; end if;
  v_admin := v_role = 'admin'; v_fin := v_role in ('admin','finance'); v_ops := v_role in ('admin','ops','documentation','sales','management');
  return query
  with raw as (
    -- free days ending: from the free-day tracker (discharge date plus free days), not yet returned, ending in the next 2 days
    select 'free_days_ending'::text k, 'amber'::text s, 'Free days ending on ' || d.ref t,
           'Free days end ' || to_char(d.free_ends_on, 'DD Mon YYYY') b, '/freight/' || d.ff_id l, 'fd-' || d.ff_id k2
      from (select distinct on (x.ff_id) x.* from public._detention_rows(v_ten, false) x order by x.ff_id) d
     where v_ops and d.returned_on is null and d.days_left between 0 and 2
    union all
    -- ETA changed in the last 3 days (from the audit trail)
    select 'eta_changed', 'amber', 'ETA changed on ' || f.ref,
           'Was ' || coalesce(to_char((a.old_data ->> 'eta')::timestamptz, 'DD Mon'), '-') || ', now ' || coalesce(to_char((a.new_data ->> 'eta')::timestamptz, 'DD Mon'), '-'), '/freight/' || f.id, 'eta-' || a.id
      from public.audit_log a join public.ff_shipments f on f.id = a.record_id
     where v_ops and a.tenant_id = v_ten and a.table_name = 'ff_shipments' and a.action = 'UPDATE' and a.changed_at > now() - interval '3 days'
       and f.deleted_at is null and (a.old_data ->> 'eta') is distinct from (a.new_data ->> 'eta') and (a.old_data ->> 'eta') is not null
    union all
    -- lifecycle step not updated for 7 days
    select 'lifecycle_stale', 'amber', f.ref || ' has not moved for 7 days', 'Last step ' || coalesce(f.lc_last_step, 'none') || ' on ' || coalesce(to_char(f.lc_last_at, 'DD Mon'), 'a long time ago'), '/freight/' || f.id, 'lc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and coalesce(f.lc_closed, false) = false and coalesce(f.on_hold, false) = false
       and coalesce(f.lc_last_at, f.created_at) < now() - interval '7 days' and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
    union all
    -- invoice unpaid: due date, +7, +15, +30 days, to Finance then Admin
    select 'invoice_unpaid', case when current_date - i.due_date >= 15 then 'red' else 'amber' end,
           coalesce(i.erp_ref, i.invoice_no) || ' unpaid, ' || (current_date - i.due_date) || ' days past due',
           coalesce(i.party_name, '') || ' · ' || i.currency || ' ' || public._invoice_balance(i.id)::text,
           '/accounts', 'inv-' || i.id || '-' || (case when current_date - i.due_date >= 30 then 30 when current_date - i.due_date >= 15 then 15 when current_date - i.due_date >= 7 then 7 else 0 end)
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and i.doc_kind = 'Tax Invoice' and public._invoice_balance(i.id) > 0.005 and coalesce(i.status, '') <> 'Cancelled'
       and i.due_date is not null and i.due_date <= current_date
    union all
    -- approval waiting (immediately, then every day it is still waiting)
    select 'approval_waiting', case when current_date - a.requested_at::date >= 3 then 'red' else 'amber' end, 'Approval waiting: ' || coalesce(a.summary, a.entity_type),
           'Asked by ' || a.requested_by || ', waiting ' || (current_date - a.requested_at::date) || ' day(s)', '/approvals', 'ap-' || a.id || '-' || current_date
      from public.approvals a
     where public.is_approver() and a.tenant_id = v_ten and a.status = 'Pending' and coalesce(a.requested_by_user, '00000000-0000-0000-0000-000000000000'::uuid) <> auth.uid()
    union all
    -- a document the next step needs: hazardous cargo with no MSDS
    select 'document_missing', 'amber', 'MSDS missing on ' || f.ref, 'Hazardous cargo cannot move to the next step without it', '/freight/' || f.id, 'doc-' || f.id
      from public.ff_shipments f
     where v_ops and f.tenant_id = v_ten and f.deleted_at is null and coalesce(f.lc_closed, false) = false and coalesce(f.hazmat_status, '') not in ('', 'None', 'Not hazardous', 'No') and f.msds_path is null
    union all
    -- a failed Zoho push
    select 'zoho_failed', 'red', 'Zoho push failed for ' || coalesce(i.erp_ref, i.invoice_no), coalesce(i.zoho_exception_reason, 'Tried ' || i.zoho_push_attempts || ' time(s)'), '/accounts', 'zoho-' || i.id
      from public.invoices i
     where v_fin and i.tenant_id = v_ten and i.deleted_at is null and coalesce(i.zoho_push_attempts, 0) > 0 and i.zoho_pushed_at is null and i.zoho_invoice_id is null and coalesce(i.zoho_exception_reason, '') = ''
    union all
    -- quotes about to expire (digest content)
    select 'quote_expiring', 'amber', 'Quote ' || q.quote_no || ' expires ' || to_char(q.valid_until, 'DD Mon'), coalesce(q.customer_name, ''), '/freight/quotations', 'q-' || q.id
      from public.quotations q
     where v_ops and q.tenant_id = v_ten and q.valid_until between current_date and current_date + 3 and coalesce(q.status, '') in ('Draft', 'Sent', 'Open')
  )
  select r.k, r.s, r.t, r.b, r.l, r.k2 from raw r
   where v_admin and public.notify_critical(r.k)   -- Admin alerts cannot be switched off
      or not exists (select 1 from public.notification_prefs p where p.tenant_id = v_ten and p.user_id = auth.uid() and p.type = r.k and p.enabled = false);
end $$;
revoke all on function public.rks_alerts() from public, anon;
grant execute on function public.rks_alerts() to authenticated;
