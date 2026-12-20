-- 2240 · Fedrex built the RKS way (Siddharth 20 Dec 2026: "Build it", task thread cmsg_01G3LhzFC2wcU5opMMuwi7FgG6DyY5hJosfcCjnSCaYWoR).
-- Fedrex tables only (cfs_*); RKS and Kinetic data are not touched. Every new table goes through cfs_wire, so it is tenant-scoped
-- by RLS (cfs_ok) and audited like the other Fedrex tables. Undo: 2240_undo.sql. Proof: 2240_proof.sql. NOT APPLIED until he says yes.
--
-- 1. cfs_jo_steps: the job order lifecycle (his 19 steps). One row per job order and step when someone sets a planned date,
--    ticks a step by hand or unticks one (with a reason). Steps the job order's own data proves are ticked on screen without a row.
-- 2. cfs_jo_legs: transhipment legs (mother vessel, feeder). The last leg's ETA drives the pipeline when present.
-- 3. cfs_containers.dsr_remark / dsr_internal: the DSR's customer remark (goes on the customer sheet) and internal remark (never does).
-- 4. cfs_job_orders.cancelled_at / cancel_reason / cancelled_by_name: cancel before CFS IN only, with a reason (decision 9).
-- 5. cfs_receipts: payments received against a sales invoice (date, mode, UTR or cheque, amount, TDS, advice file); voided, never deleted.
--    A trigger keeps cfs_invoices.paid_amount / paid_on equal to the receipts' sum, so every existing screen stays right.
-- 6. cfs_receipt_docs + cfs_make_receipt(invoice): the Payment receipt number (FRC/MSW26-27/001, FRC/DRT26-27/001), made only when
--    the issued invoice is paid in full; making it again keeps the same number and date.

-- ---------------------------------------------------------------------------------------------------------------- 1. lifecycle
create table if not exists public.cfs_jo_steps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  job_order_id uuid not null references public.cfs_job_orders(id) on delete cascade,
  step int not null check (step between 1 and 19),
  planned_date date,
  done boolean,                -- null = follow the job order's data; true = ticked by hand; false = unticked by hand
  done_at timestamptz,
  done_by_name text,
  note text,
  untick_reason text,
  updated_at timestamptz not null default now(),
  unique (job_order_id, step)
);
create index if not exists cfs_jo_steps_jo on public.cfs_jo_steps (tenant_id, job_order_id);
select public.cfs_wire('cfs_jo_steps', 'cfs.jo');
-- an untick always carries its reason (his rule: reasons where the flow asks, plus any untick)
alter table public.cfs_jo_steps drop constraint if exists cfs_jo_steps_untick_reason;
alter table public.cfs_jo_steps add constraint cfs_jo_steps_untick_reason check (done is distinct from false or nullif(btrim(untick_reason), '') is not null);

-- ---------------------------------------------------------------------------------------------------------------- 2. transhipment
create table if not exists public.cfs_jo_legs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  job_order_id uuid not null references public.cfs_job_orders(id) on delete cascade,
  leg int not null,
  kind text not null default 'feeder' check (kind in ('mother', 'feeder')),
  vessel text, voyage text, vessel_id uuid references public.cfs_vessels(id), voyage_id uuid references public.cfs_voyages(id),
  from_port text, to_port text, etd date, eta date,
  created_at timestamptz not null default now(),
  unique (job_order_id, leg)
);
create index if not exists cfs_jo_legs_jo on public.cfs_jo_legs (tenant_id, job_order_id);
select public.cfs_wire('cfs_jo_legs', 'cfs.jo');

-- ---------------------------------------------------------------------------------------------------------------- 3 and 4. columns
alter table public.cfs_containers add column if not exists dsr_remark text;
alter table public.cfs_containers add column if not exists dsr_internal text;
alter table public.cfs_job_orders add column if not exists cancelled_at timestamptz;
alter table public.cfs_job_orders add column if not exists cancel_reason text;
alter table public.cfs_job_orders add column if not exists cancelled_by_name text;

-- cancel: before CFS IN only, Admin only, with a reason
create or replace function public.cfs_jo_cancel_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.cancelled_at is not null and old.cancelled_at is null then
    if public.auth_role() <> 'admin' then raise exception 'Only an Admin can cancel a job order.' using errcode = 'insufficient_privilege'; end if;
    if nullif(btrim(new.cancel_reason), '') is null then raise exception 'A reason is needed to cancel a job order.'; end if;
    if exists (select 1 from public.cfs_containers c where c.job_order_id = new.id and c.cfs_in_date is not null) then
      raise exception 'A job order can be cancelled only before CFS IN.';
    end if;
    new.cancelled_by_name := (select name from public.profiles where id = auth.uid());
  end if;
  if new.cancelled_at is null and old.cancelled_at is not null and public.auth_role() <> 'admin' then
    raise exception 'Only an Admin can bring back a cancelled job order.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists cfs_jo_cancel_guard on public.cfs_job_orders;
create trigger cfs_jo_cancel_guard before update of cancelled_at on public.cfs_job_orders for each row execute function public.cfs_jo_cancel_guard();

-- ---------------------------------------------------------------------------------------------------------------- 5. receipts
create table if not exists public.cfs_receipts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  invoice_id uuid not null references public.cfs_invoices(id),
  received_on date not null,
  mode text not null default 'NEFT/RTGS' check (mode in ('NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other')),
  reference text,                -- UTR, cheque or DD number
  amount numeric not null default 0 check (amount >= 0),
  tds_amount numeric not null default 0 check (tds_amount >= 0),
  advice_path text,              -- payment advice or TDS declaration file in cfs-files
  note text,
  voided_at timestamptz, void_reason text,
  created_by uuid default auth.uid(), created_by_name text,
  created_at timestamptz not null default now(),
  check (amount + tds_amount > 0)
);
create index if not exists cfs_receipts_inv on public.cfs_receipts (tenant_id, invoice_id);
select public.cfs_wire('cfs_receipts', 'cfs.invoices');

create or replace function public.cfs_receipts_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_inv uuid := coalesce(new.invoice_id, old.invoice_id); v_sum numeric; v_last date;
begin
  select coalesce(sum(amount + tds_amount), 0), max(received_on) into v_sum, v_last
    from public.cfs_receipts where invoice_id = v_inv and voided_at is null;
  update public.cfs_invoices set paid_amount = v_sum, paid_on = v_last where id = v_inv;
  return null;
end $$;
drop trigger if exists cfs_receipts_sync on public.cfs_receipts;
create trigger cfs_receipts_sync after insert or update on public.cfs_receipts for each row execute function public.cfs_receipts_sync();

-- ---------------------------------------------------------------------------------------------------------------- 6. receipt numbers
create table if not exists public.cfs_receipt_docs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  invoice_id uuid not null unique references public.cfs_invoices(id),
  receipt_no text not null, series text not null, seq int not null, receipt_date date not null,
  made_by_name text, made_at timestamptz not null default now(),
  unique (tenant_id, receipt_no), unique (tenant_id, series, seq)
);
alter table public.cfs_receipt_docs enable row level security;
revoke all on public.cfs_receipt_docs from anon, public;
grant select on public.cfs_receipt_docs to authenticated;
drop policy if exists "cfs read" on public.cfs_receipt_docs;
create policy "cfs read" on public.cfs_receipt_docs for select to authenticated using (public.cfs_ok(tenant_id, 'cfs.invoices.view'));

create or replace function public.cfs_make_receipt(p_invoice uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv public.cfs_invoices%rowtype; d public.cfs_receipt_docs%rowtype; v_today date := (now() at time zone 'Asia/Kolkata')::date;
        v_fy text; v_series text; v_seq int;
begin
  select * into inv from public.cfs_invoices where id = p_invoice;
  if not found then raise exception 'That invoice does not exist.'; end if;
  if not public.cfs_ok(inv.tenant_id, 'cfs.invoices.view') then raise exception 'You do not have access to invoices.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.cfs_receipt_docs where invoice_id = p_invoice;
  if found then return jsonb_build_object('receipt_no', d.receipt_no, 'receipt_date', d.receipt_date, 'again', true); end if;
  if inv.status <> 'issued' then raise exception 'A receipt is made only for an issued tax invoice.'; end if;
  if coalesce(inv.paid_amount, 0) + 0.5 < inv.total then raise exception 'A receipt is made only when the invoice is paid in full. Record the payment first.'; end if;
  v_fy := case when extract(month from v_today) >= 4 then to_char(v_today, 'YY') || '-' || to_char(v_today + interval '1 year', 'YY')
               else to_char(v_today - interval '1 year', 'YY') || '-' || to_char(v_today, 'YY') end;
  v_series := 'FRC/' || case when inv.partner_code = 'DRT' then 'DRT' else 'MSW' end || v_fy;
  perform pg_advisory_xact_lock(hashtext(inv.tenant_id::text || v_series));
  select coalesce(max(seq), 0) + 1 into v_seq from public.cfs_receipt_docs where tenant_id = inv.tenant_id and series = v_series;
  insert into public.cfs_receipt_docs (tenant_id, invoice_id, receipt_no, series, seq, receipt_date, made_by_name)
  values (inv.tenant_id, inv.id, v_series || '/' || lpad(v_seq::text, 3, '0'), v_series, v_seq, v_today, (select name from public.profiles where id = auth.uid()))
  returning * into d;
  return jsonb_build_object('receipt_no', d.receipt_no, 'receipt_date', d.receipt_date, 'again', false);
end $$;
revoke all on function public.cfs_make_receipt(uuid) from public, anon;
grant execute on function public.cfs_make_receipt(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------- 7. small grants
-- a wrong transhipment leg can be removed (logged on the job order with a reason by the screen)
grant delete on public.cfs_jo_legs to authenticated;
drop policy if exists "cfs delete" on public.cfs_jo_legs;
create policy "cfs delete" on public.cfs_jo_legs for delete to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.cfs_can('cfs.jo.use')));
-- Accounts can attach a payment advice or TDS declaration to a receipt (cfs-files, tenant folder)
drop policy if exists "cfs files write" on storage.objects;
create policy "cfs files write" on storage.objects for insert to authenticated with check ((bucket_id = 'cfs-files') and
  case when ((storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    then (public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.jo.use') or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.noc.use') or public.cfs_ok(((storage.foldername(name))[1])::uuid, 'cfs.invoices.use'))
    else false end);
