-- A second run stops here and changes nothing; 3901_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3901 and signature = '(done)') then raise exception '3901 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3901 (Siddharth, 26 Dec: purchases, scanned invoices, paid flow "same as RKS"). Fedrex tables (cfs_*) and the Fedrex file folder (cfs-files) only; RKS and Kinetic are not touched.
--  1. Purchase bills keep their papers: the vendor's invoice that was read, payment advices, anything else.
--  2. Payments received the RKS way: "Paid after TDS deduction" or "Paid in full (No TDS deducted)", a UTR (cash: receipt number), and the payment advice or the bank line it came in on.
--     The rules now sit in the database too: never more than is due, never in the future, never edited, only voided with a reason.
--  3. A bank line can be picked for a payment in or out. One line can pay several invoices, never for more than the line itself. Voiding the payment frees the line.
--  4. The bank statement can be loaded from the bank's file until the feed is connected; the same line is never taken twice.
--  5. First numbers of each series. The screens fill the next number by themselves; it can still be changed before saving.

-- 1. papers of a purchase bill
create table if not exists public.cfs_bill_files (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), bill_id uuid not null references public.cfs_bills(id),
  kind text not null default 'Vendor invoice' check (kind in ('Vendor invoice', 'Payment advice', 'Other')), file_name text not null, storage_path text not null, size_bytes bigint,
  removed_at timestamptz, removed_by_name text, uploaded_by uuid default auth.uid(), by_name text, at timestamptz not null default now()
);
create index if not exists cfs_billfiles_bill on public.cfs_bill_files (tenant_id, bill_id);
select public.cfs_wire('cfs_bill_files', 'cfs.bills');

drop policy if exists "cfs files write" on storage.objects;
create policy "cfs files write" on storage.objects for insert to authenticated with check ((bucket_id = 'cfs-files') and
  case when ((storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    then (public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.jo.use') or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.noc.use') or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.invoices.use')
       or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.bills.use') or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.masters.use') or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.jo.mail.use'))
    else false end);
-- papers with money or bank details on them (bills, receipts, party papers) are read only by the people of that page; everything else as before
drop policy if exists "cfs files read" on storage.objects;
create policy "cfs files read" on storage.objects for select to authenticated using ((bucket_id = 'cfs-files') and
  case when ((storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    then case (storage.foldername(name))[2]
           when 'bills' then public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.bills.view')
           when 'receipts' then public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.invoices.view')
           when 'parties' then public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.masters.view')
           else public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.jo.view') end
    else false end);

-- 2 and 3. payments
alter table public.cfs_receipts add column if not exists paid_how text check (paid_how in ('tds', 'full')), add column if not exists bank_txn_id uuid references public.cfs_bank_txns(id),
  add column if not exists tds_letter_path text, add column if not exists tds_letter_at timestamptz;
alter table public.cfs_bill_payments add column if not exists advice_path text, add column if not exists bank_txn_id uuid references public.cfs_bank_txns(id);
create index if not exists cfs_receipts_bank on public.cfs_receipts (bank_txn_id) where bank_txn_id is not null;
create index if not exists cfs_billpay_bank on public.cfs_bill_payments (bank_txn_id) where bank_txn_id is not null;

create or replace function public.cfs_receipt_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare i public.cfs_invoices; v_notes numeric; v_due numeric;
begin
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - array['voided_at', 'void_reason', 'tds_letter_path', 'tds_letter_at']) <> (to_jsonb(old) - array['voided_at', 'void_reason', 'tds_letter_path', 'tds_letter_at']) then raise exception 'A payment is never edited: void it with a reason and record it again.'; end if;
    if old.voided_at is not null then raise exception 'This payment is voided already.'; end if;
    -- the customer's TDS letter often comes weeks later: it is the one thing added to a payment afterwards, never taken off
    if old.tds_letter_path is not null and new.tds_letter_path is null then raise exception 'The TDS letter stays on the payment.'; end if;
    if new.tds_letter_path is distinct from old.tds_letter_path then new.tds_letter_at := now(); end if;
    if new.voided_at is not null and coalesce(btrim(new.void_reason), '') = '' then raise exception 'A reason is needed to void a payment.'; end if;
    return new;
  end if;
  select * into i from public.cfs_invoices where id = new.invoice_id and tenant_id = new.tenant_id for update;
  if not found then raise exception 'Invoice not found.'; end if;
  if i.status = 'cancelled' or i.deleted_at is not null then raise exception 'This invoice is cancelled or deleted. No payment can be recorded on it.'; end if;
  if new.received_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The payment date cannot be in the future.'; end if;
  if coalesce(btrim(new.reference), '') = '' then raise exception 'Type the UTR, cheque or DD number (cash: the receipt number).'; end if;
  if new.bank_txn_id is null and coalesce(new.advice_path, '') = '' and new.mode <> 'Cash' then raise exception 'Attach the payment advice, or pick the bank line the money came in on.'; end if;
  if new.paid_how = 'full' and new.tds_amount > 0 then raise exception 'Paid in full means no TDS was deducted.'; end if;
  select coalesce(sum(case when kind = 'credit' then total else -total end), 0) into v_notes from public.cfs_notes where invoice_id = i.id and status = 'approved';
  select i.total - v_notes - coalesce(sum(amount + tds_amount), 0) into v_due from public.cfs_receipts where invoice_id = i.id and voided_at is null;
  if new.amount + new.tds_amount > v_due + 0.5 then raise exception 'That is more than is still due on this invoice.'; end if;
  new.voided_at := null; new.void_reason := null;
  new.created_by := auth.uid(); new.created_by_name := coalesce((select name from public.profiles where id = auth.uid()), new.created_by_name);
  return new;
end $$;
drop trigger if exists cfs_receipt_before on public.cfs_receipts;
create trigger cfs_receipt_before before insert or update on public.cfs_receipts for each row execute function public.cfs_receipt_before();

-- the bank line follows the payments that use it
create or replace function public.cfs_bank_link() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare b public.cfs_bank_txns; v_in numeric; v_out numeric;
begin
  if new.bank_txn_id is null then return null; end if;
  select * into b from public.cfs_bank_txns where id = new.bank_txn_id and tenant_id = new.tenant_id for update;
  if not found then raise exception 'That bank line is not in the statement.'; end if;
  select coalesce(sum(amount), 0) into v_in from public.cfs_receipts where bank_txn_id = b.id and voided_at is null;
  select coalesce(sum(amount), 0) into v_out from public.cfs_bill_payments where bank_txn_id = b.id and voided_at is null;
  if v_in > b.credit + 0.5 or v_out > b.debit + 0.5 then raise exception 'The bank line of % does not cover this payment.', to_char(b.txn_date, 'DD/MM/YYYY'); end if;
  update public.cfs_bank_txns set match_status = case when v_in + v_out > 0 then 'approved' else 'none' end,
         matched_by_name = case when v_in + v_out > 0 then (select name from public.profiles where id = auth.uid()) end where id = b.id;
  return null;
end $$;
drop trigger if exists cfs_receipts_bank on public.cfs_receipts;
create trigger cfs_receipts_bank after insert or update on public.cfs_receipts for each row execute function public.cfs_bank_link();
drop trigger if exists cfs_bill_payments_bank on public.cfs_bill_payments;
create trigger cfs_bill_payments_bank after insert or update on public.cfs_bill_payments for each row execute function public.cfs_bank_link();

-- people who record payments but do not hold the bank tick see only the free lines of the right side, without the balance
create or replace function public.cfs_bank_free(p_side text) returns table(id uuid, txn_date date, narration text, ref text, amount numeric, free numeric)
language plpgsql stable security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id();
begin
  if not ((p_side = 'in' and public.cfs_ok(t, 'cfs.invoices.use')) or (p_side = 'out' and public.cfs_ok(t, 'cfs.bills.use'))) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query select x.id, x.txn_date, x.narration, x.ref, x.amt, x.amt - x.used from (
    select b.id, b.txn_date, b.narration, b.ref, case when p_side = 'in' then b.credit else b.debit end amt,
      case when p_side = 'in' then coalesce((select sum(r.amount) from public.cfs_receipts r where r.bank_txn_id = b.id and r.voided_at is null), 0)
           else coalesce((select sum(r.amount) from public.cfs_bill_payments r where r.bank_txn_id = b.id and r.voided_at is null), 0) end used
      from public.cfs_bank_txns b where b.tenant_id = t) x
   where x.amt - x.used >= 1 order by x.txn_date desc limit 300;
end $$;
revoke all on function public.cfs_bank_free(text) from public, anon; grant execute on function public.cfs_bank_free(text) to authenticated;

-- 4. statement from the bank's file
alter table public.cfs_bank_txns add column if not exists import_key text, add column if not exists source text;
create unique index if not exists cfs_bank_import_key on public.cfs_bank_txns (tenant_id, import_key) where import_key is not null;
create or replace function public.cfs_bank_import(p_rows jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); r jsonb; n int := 0; dup int := 0; k int;
begin
  if not public.cfs_ok(t, 'cfs.bank.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if jsonb_array_length(coalesce(p_rows, '[]')) > 5000 then raise exception 'Load at most 5,000 lines at a time.'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    if coalesce((r->>'debit')::numeric, 0) < 0 or coalesce((r->>'credit')::numeric, 0) < 0 or coalesce((r->>'debit')::numeric, 0) + coalesce((r->>'credit')::numeric, 0) = 0 then raise exception 'A statement line needs an amount paid in or paid out.'; end if;
    insert into public.cfs_bank_txns (tenant_id, txn_date, narration, ref, debit, credit, balance, import_key, source)
    values (t, (r->>'date')::date, nullif(r->>'narration', ''), nullif(r->>'ref', ''), coalesce((r->>'debit')::numeric, 0), coalesce((r->>'credit')::numeric, 0), nullif(r->>'balance', '')::numeric, r->>'key', 'Statement file')
    on conflict (tenant_id, import_key) where import_key is not null do nothing;
    get diagnostics k = row_count; if k = 1 then n := n + 1; else dup := dup + 1; end if;
  end loop;
  return jsonb_build_object('added', n, 'known', dup);
end $$;
revoke all on function public.cfs_bank_import(jsonb) from public, anon; grant execute on function public.cfs_bank_import(jsonb) to authenticated;

-- 5. first number of each series ({FY} moves by itself on 1 April and the count starts again at 1)
insert into public.cfs_config (tenant_id, key, value, note)
select t.id, v.k, v.v, 'First number of the series; the next one is filled in by itself' from public.tenants t cross join (values
  ('inv_pattern_mswc', 'FTM/26-27/0885'), ('inv_pattern_drt', 'FTM/26-27/0885'), ('pi_pattern_mswc', 'FPI/MSW26-27/0001'), ('pi_pattern_drt', 'FPI/DRT26-27/0001'),
  ('noc_pattern_mswc', 'NOC/MSW26-27/0001'), ('noc_pattern_drt', 'NOC/DRT26-27/0001')) v(k, v)
 where public.is_fedrex_tenant(t.id) on conflict (tenant_id, key) do nothing;

do $r$ declare f text; begin
  foreach f in array array['cfs_receipt_before()', 'cfs_bank_link()'] loop execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
end $r$;
insert into public._functions_before (migration, signature, body) values (3901, '(done)', 'select 1');
notify pgrst, 'reload schema';
