-- 0403 Fedrex F8: sales invoices, purchase bills, credit and debit notes. Additive only: new cfs_* tables, nothing existing is touched.
-- Invoice numbers are typed by hand (series FTM/26-27/nnnn); a duplicate is refused per CFS. Nothing is ever deleted: a wrong invoice is cancelled, a correction is a note.

create table if not exists public.cfs_invoices (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  partner_code text not null, invoice_no text not null, invoice_date date not null default current_date,
  job_order_id uuid references public.cfs_job_orders(id), lot_id uuid references public.cfs_lots(id),
  customer_id uuid references public.cfs_customers(id), customer_name text not null, customer_gstin text, customer_address text, place_of_supply text,
  bl_no text, sac text not null default '996521', gst_mode text not null default 'intra' check (gst_mode in ('intra', 'inter', 'none')),
  subtotal numeric not null default 0, cgst numeric not null default 0, sgst numeric not null default 0, igst numeric not null default 0, total numeric not null default 0,
  irn text, status text not null default 'issued' check (status in ('draft', 'issued', 'cancelled')), cancel_reason text, remarks text,
  paid_amount numeric not null default 0, paid_on date, zoho_ref text,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, partner_code, invoice_no)
);
create index if not exists cfs_inv_jo on public.cfs_invoices (tenant_id, job_order_id);
create index if not exists cfs_inv_date on public.cfs_invoices (tenant_id, invoice_date desc);

create table if not exists public.cfs_invoice_lines (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), invoice_id uuid not null references public.cfs_invoices(id),
  sr int not null, description text not null, container_id uuid references public.cfs_containers(id), container_no text, sac text,
  qty numeric not null default 1, rate numeric not null default 0, amount numeric not null default 0, tariff_note text
);
create index if not exists cfs_invl_inv on public.cfs_invoice_lines (tenant_id, invoice_id);

create table if not exists public.cfs_bills (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  bill_no text not null, bill_date date not null default current_date, vendor_id uuid references public.cfs_vendors(id), vendor_name text not null,
  job_order_id uuid references public.cfs_job_orders(id), partner_code text, description text,
  subtotal numeric not null default 0, gst numeric not null default 0, total numeric not null default 0,
  paid_amount numeric not null default 0, paid_on date, due_date date, zoho_ref text,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, vendor_name, bill_no)
);
create index if not exists cfs_bill_jo on public.cfs_bills (tenant_id, job_order_id);

create table if not exists public.cfs_notes (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  kind text not null check (kind in ('credit', 'debit')), note_no text not null, note_date date not null default current_date,
  invoice_id uuid references public.cfs_invoices(id), bill_id uuid references public.cfs_bills(id), partner_code text,
  amount numeric not null check (amount > 0), gst numeric not null default 0, reason text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')), decided_by uuid, decided_by_name text, decided_at timestamptz,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, kind, note_no)
);

select public.cfs_wire('cfs_invoices', 'cfs.invoices');
select public.cfs_wire('cfs_invoice_lines', 'cfs.invoices');
select public.cfs_wire('cfs_bills', 'cfs.bills');
select public.cfs_wire('cfs_notes', 'cfs.notes');

-- a pending note becomes approved or rejected only by someone holding the approvals tick (Admin always does); amounts of a decided note are frozen
create or replace function public.cfs_note_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then new.status := 'pending'; new.decided_by := null; new.decided_at := null; new.decided_by_name := null; end if;
  if tg_op = 'UPDATE' then
    if old.status <> 'pending' and (new.amount <> old.amount or new.reason <> old.reason or new.status <> old.status) then raise exception 'A decided note cannot be changed.'; end if;
    if new.status <> old.status then
      if not public.can('cfs.approvals.use') then raise exception 'Only someone holding the approvals tick can approve or reject a note.'; end if;
      if old.created_by = auth.uid() then raise exception 'You cannot approve or reject your own note.'; end if;
      new.decided_by := auth.uid(); new.decided_at := now();
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists cfs_notes_before on public.cfs_notes;
create trigger cfs_notes_before before insert or update on public.cfs_notes for each row execute function public.cfs_note_before();

-- an invoice's figures and number are frozen once issued; only payment, IRN, cancellation and remarks may change
create or replace function public.cfs_invoice_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'UPDATE' and old.status = 'issued' then
    if new.invoice_no <> old.invoice_no or new.subtotal <> old.subtotal or new.total <> old.total or new.partner_code <> old.partner_code then
      raise exception 'An issued invoice cannot be changed. Cancel it with a reason or raise a note.';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' and coalesce(new.cancel_reason, '') = '' then raise exception 'A reason is needed to cancel an invoice.'; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists cfs_invoices_before on public.cfs_invoices;
create trigger cfs_invoices_before before insert or update on public.cfs_invoices for each row execute function public.cfs_invoice_before();
