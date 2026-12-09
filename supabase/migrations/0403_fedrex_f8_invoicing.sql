-- 0403 Fedrex F8: sales invoices, purchase bills, credit and debit notes. Additive only: new cfs_* tables, nothing existing is touched.
-- Invoice numbers are typed by hand (series FTM/26-27/nnnn); a duplicate is refused per CFS. Nothing is ever deleted: a wrong invoice is cancelled, a correction is a note.

create table if not exists public.cfs_invoices (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  partner_code text not null, invoice_no text not null, invoice_date date not null default current_date,
  job_order_id uuid references public.cfs_job_orders(id), lot_id uuid references public.cfs_lots(id),
  customer_id uuid references public.cfs_customers(id), customer_name text not null, customer_gstin text, customer_address text, place_of_supply text,
  bl_no text, sac text not null default '996521', gst_mode text not null default 'intra' check (gst_mode in ('intra', 'inter', 'none')),
  subtotal numeric not null default 0, cgst numeric not null default 0, sgst numeric not null default 0, igst numeric not null default 0, total numeric not null default 0,
  irn text, needs_refresh boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'issued', 'cancelled')), cancel_reason text, remarks text,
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

-- Draft -> issued -> (cancelled). A draft may change freely; once issued, number, CFS, customer, GST split, amounts and lines are frozen and the status can only go to cancelled (with a reason).
create or replace function public.cfs_invoice_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then new.status := 'draft'; end if;
  if tg_op = 'UPDATE' then
    if old.status = 'draft' and new.status = 'issued' and coalesce(current_setting('cfs.inv_issue', true), '') <> '1' then raise exception 'An invoice is issued only through the Issue step.'; end if;
    if old.status = 'draft' and coalesce(current_setting('cfs.inv_rpc', true), '') <> '1' and (new.subtotal <> old.subtotal or new.cgst <> old.cgst or new.sgst <> old.sgst or new.igst <> old.igst or new.total <> old.total or new.gst_mode <> old.gst_mode) then raise exception 'Draft amounts change only by saving the draft.'; end if;
    if old.status in ('issued', 'cancelled') and new.status = 'draft' then raise exception 'An issued invoice cannot go back to draft.'; end if;
    if old.status = 'cancelled' and new.status <> 'cancelled' then raise exception 'A cancelled invoice stays cancelled.'; end if;
    if old.status in ('issued', 'cancelled') and (new.invoice_no <> old.invoice_no or new.partner_code <> old.partner_code or new.customer_name <> old.customer_name or new.customer_gstin is distinct from old.customer_gstin
       or new.gst_mode <> old.gst_mode or new.subtotal <> old.subtotal or new.cgst <> old.cgst or new.sgst <> old.sgst or new.igst <> old.igst or new.total <> old.total or new.job_order_id is distinct from old.job_order_id or new.sac <> old.sac) then
      raise exception 'An issued invoice cannot be changed. Cancel it with a reason or raise a note.';
    end if;
    if new.status = 'cancelled' and old.status <> 'cancelled' and coalesce(new.cancel_reason, '') = '' then raise exception 'A reason is needed to cancel an invoice.'; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists cfs_invoices_before on public.cfs_invoices;
create trigger cfs_invoices_before before insert or update on public.cfs_invoices for each row execute function public.cfs_invoice_before();

-- lines may only change while the invoice is a draft
create or replace function public.cfs_invoice_line_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare st text;
begin
  select status into st from public.cfs_invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if st is distinct from 'draft' and coalesce(current_setting('cfs.inv_rpc', true), '') <> '1' then raise exception 'The lines of an issued invoice are frozen.'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cfs_invoice_line_guard on public.cfs_invoice_lines;
create trigger cfs_invoice_line_guard before insert or update or delete on public.cfs_invoice_lines for each row execute function public.cfs_invoice_line_guard();

-- header and lines saved together as a draft in one call (totals worked out here, never trusted from the screen)
create or replace function public.cfs_save_invoice(p_invoice jsonb, p_lines jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p_invoice->>'id', '')::uuid; v_sub numeric; v_mode text := coalesce(p_invoice->>'gst_mode', 'intra'); v_cg numeric := 0; v_sg numeric := 0; v_ig numeric := 0; l jsonb; i int := 0;
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The invoice has no lines.'; end if;
  select coalesce(sum(coalesce((x->>'qty')::numeric, 1) * coalesce((x->>'rate')::numeric, 0)), 0) into v_sub from jsonb_array_elements(p_lines) x;
  if v_mode = 'intra' then v_cg := round(v_sub * 0.09, 2); v_sg := v_cg; elsif v_mode = 'inter' then v_ig := round(v_sub * 0.18, 2); end if;
  perform set_config('cfs.inv_rpc', '1', true);
  if v_id is null then
    insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, invoice_date, job_order_id, lot_id, customer_id, customer_name, customer_gstin, customer_address, place_of_supply, bl_no, sac, gst_mode, subtotal, cgst, sgst, igst, total, irn, remarks, status, created_by_name)
    values (t, p_invoice->>'partner_code', btrim(p_invoice->>'invoice_no'), coalesce((p_invoice->>'invoice_date')::date, current_date), nullif(p_invoice->>'job_order_id', '')::uuid, nullif(p_invoice->>'lot_id', '')::uuid, nullif(p_invoice->>'customer_id', '')::uuid,
      p_invoice->>'customer_name', p_invoice->>'customer_gstin', p_invoice->>'customer_address', p_invoice->>'place_of_supply', p_invoice->>'bl_no', coalesce(p_invoice->>'sac', '996521'), v_mode, v_sub, v_cg, v_sg, v_ig, v_sub + v_cg + v_sg + v_ig, nullif(p_invoice->>'irn', ''), nullif(p_invoice->>'remarks', ''), 'draft', p_invoice->>'created_by_name')
    returning id into v_id;
  else
    if not exists (select 1 from public.cfs_invoices where id = v_id and tenant_id = t and status = 'draft') then raise exception 'Only a draft can be saved again.'; end if;
    update public.cfs_invoices set invoice_no = btrim(p_invoice->>'invoice_no'), invoice_date = coalesce((p_invoice->>'invoice_date')::date, invoice_date), gst_mode = v_mode, subtotal = v_sub, cgst = v_cg, sgst = v_sg, igst = v_ig, total = v_sub + v_cg + v_sg + v_ig,
      irn = nullif(p_invoice->>'irn', ''), remarks = nullif(p_invoice->>'remarks', ''), place_of_supply = p_invoice->>'place_of_supply', needs_refresh = false where id = v_id;
    delete from public.cfs_invoice_lines where invoice_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    insert into public.cfs_invoice_lines (tenant_id, invoice_id, sr, description, container_id, container_no, sac, qty, rate, amount, tariff_note)
    values (t, v_id, i, l->>'description', nullif(l->>'container_id', '')::uuid, nullif(l->>'container_no', ''), coalesce(p_invoice->>'sac', '996521'), coalesce((l->>'qty')::numeric, 1), coalesce((l->>'rate')::numeric, 0), coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), nullif(l->>'note', ''));
  end loop;
  perform set_config('cfs.inv_rpc', '', true);
  return v_id;
end $$;
revoke all on function public.cfs_save_invoice(jsonb, jsonb) from public, anon; grant execute on function public.cfs_save_invoice(jsonb, jsonb) to authenticated;

-- issuing: a draft becomes issued, the job order is marked invoiced, history written. After this the invoice is frozen.
create or replace function public.cfs_issue_invoice(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); inv public.cfs_invoices;
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.'; end if;
  select * into inv from public.cfs_invoices where id = p_id and tenant_id = t and status = 'draft';
  if not found then raise exception 'Only a draft can be issued.'; end if;
  if inv.total <> (select coalesce(sum(amount), 0) + inv.cgst + inv.sgst + inv.igst from public.cfs_invoice_lines where invoice_id = p_id) then raise exception 'The lines no longer add up to the total. Save the draft again.'; end if;
  perform set_config('cfs.inv_issue', '1', true);
  update public.cfs_invoices set status = 'issued' where id = p_id;
  perform set_config('cfs.inv_issue', '', true);
  if inv.job_order_id is not null then
    update public.cfs_job_orders set invoiced = true where id = inv.job_order_id;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (t, inv.job_order_id, 'invoiced', 'Invoice ' || inv.invoice_no || ' issued', (select name from public.profiles where id = auth.uid()));
  end if;
end $$;
revoke all on function public.cfs_issue_invoice(uuid) from public, anon; grant execute on function public.cfs_issue_invoice(uuid) to authenticated;
