-- 2440 Fedrex: RKS invoicing and masters, made for a CFS (Siddharth, 21 Dec 2026: "take the invoicing and masters from rks and put it into fedrex,
-- just the system not the data, make sure everything is the same in both").
-- cfs_* only. No RKS table, function or row is touched, and no RKS data is copied. Additive: new columns, new tables, replaced cfs_ functions.
-- Kept as Fedrex had it (his Dec 12 rule "dont make any changes to the existing process flow"): an Admin approves every note; a tax invoice may be issued before it is paid;
-- invoice numbers stay typed by hand (series picked later).
--
--  1. Sales invoice lines carry SAC, unit and GST rate from the charge master, with the GST split per line, a round-off and a due date from the customer's credit days.
--     A draft prints as the Proforma invoice (optional typed proforma number); issue makes it the Tax invoice. An Admin can delete a draft with a reason and restore it.
--  2. Credit and debit notes get lines (charge, qty, rate, GST), a reason from a list, the bill-to frozen on the note, and a credit cap at the invoice total.
--  3. Purchase bills get a status (entered, approved, rejected), TDS from the vendor, and payments against the bill (part paid, paid).
--  4. Charge master gets group, unit, default rate and sales/purchase use; only an Admin changes a GST rate.
--  5. Customers and vendors get the RKS fields (code, credit days, GST treatment, TDS section, MSME, firm type, IEC, contact, bank for vendors).
--  6. New master entries are usable at once and an Admin approves or declines them afterwards; remove (delete if never used, else deactivate); merge duplicates.
-- NOT APPLIED until Siddharth says to put it live.

begin;

-- ===================================================================================================== 1. sales invoices
alter table public.cfs_invoices
  add column if not exists proforma_no text,
  add column if not exists round_off numeric not null default 0,
  add column if not exists due_date date,
  add column if not exists deleted_at timestamptz, add column if not exists deleted_by_name text, add column if not exists delete_reason text, add column if not exists deleted_invoice_no text;
alter table public.cfs_invoice_lines
  add column if not exists uom text not null default 'NOS',
  add column if not exists gst_rate numeric not null default 18,
  add column if not exists cgst numeric not null default 0, add column if not exists sgst numeric not null default 0, add column if not exists igst numeric not null default 0;

-- lines saved before 2440 were all 18%: give them their split so reports and prints add up
alter table public.cfs_invoice_lines disable trigger cfs_closed_guard;
alter table public.cfs_invoice_lines disable trigger cfs_invoice_line_guard;
update public.cfs_invoice_lines l set
  cgst = case when i.gst_mode = 'intra' then round(l.amount * 0.09, 2) else 0 end,
  sgst = case when i.gst_mode = 'intra' then round(l.amount * 0.09, 2) else 0 end,
  igst = case when i.gst_mode = 'inter' then round(l.amount * 0.18, 2) else 0 end
from public.cfs_invoices i where i.id = l.invoice_id and l.cgst = 0 and l.sgst = 0 and l.igst = 0;
alter table public.cfs_invoice_lines enable trigger cfs_closed_guard;
alter table public.cfs_invoice_lines enable trigger cfs_invoice_line_guard;

-- the issued-invoice freeze also covers the new money columns
create or replace function public.cfs_invoice_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(new.status, 'draft') <> 'draft' then raise exception 'A new invoice starts as a draft. It is issued only through the Issue step.'; end if;
    new.status := 'draft';
  end if;
  if tg_op = 'UPDATE' then
    if old.status = 'draft' and new.status = 'issued' and coalesce(current_setting('cfs.inv_issue', true), '') <> '1' then raise exception 'An invoice is issued only through the Issue step.'; end if;
    if old.status = 'draft' and coalesce(current_setting('cfs.inv_rpc', true), '') <> '1' and (new.subtotal <> old.subtotal or new.cgst <> old.cgst or new.sgst <> old.sgst or new.igst <> old.igst or new.total <> old.total or new.gst_mode <> old.gst_mode or new.round_off <> old.round_off) then raise exception 'Draft amounts change only by saving the draft.'; end if;
    if old.status in ('issued', 'cancelled') and new.status = 'draft' then raise exception 'An issued invoice cannot go back to draft.'; end if;
    if old.status = 'cancelled' and new.status <> 'cancelled' then raise exception 'A cancelled invoice stays cancelled.'; end if;
    if old.status in ('issued', 'cancelled') and (new.invoice_no <> old.invoice_no or new.partner_code <> old.partner_code or new.customer_name <> old.customer_name or new.customer_gstin is distinct from old.customer_gstin
       or new.gst_mode <> old.gst_mode or new.subtotal <> old.subtotal or new.cgst <> old.cgst or new.sgst <> old.sgst or new.igst <> old.igst or new.total <> old.total or new.round_off <> old.round_off
       or new.job_order_id is distinct from old.job_order_id or new.sac <> old.sac or new.deleted_at is distinct from old.deleted_at) then
      raise exception 'An issued invoice cannot be changed. Cancel it with a reason or raise a note.';
    end if;
    if new.status = 'cancelled' and old.status <> 'cancelled' and coalesce(new.cancel_reason, '') = '' then raise exception 'A reason is needed to cancel an invoice.'; end if;
    if old.deleted_at is not null and new.deleted_at is not null and coalesce(current_setting('cfs.inv_rpc', true), '') <> '1' then raise exception 'A deleted draft cannot be changed. An Admin can restore it.'; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists cfs_invoices_before on public.cfs_invoices;
create trigger cfs_invoices_before before insert or update on public.cfs_invoices for each row execute function public.cfs_invoice_before();

-- Save a draft (RKS save_invoice for a CFS). The GST rate of a line comes from the charge master on the server (never from the screen), 18% if the charge has none.
create or replace function public.cfs_save_invoice(p_invoice jsonb, p_lines jsonb, p_containers jsonb default '[]'::jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p_invoice->>'id', '')::uuid; v_mode text := coalesce(nullif(p_invoice->>'gst_mode', ''), 'intra');
  v_sub numeric := 0; v_cg numeric := 0; v_sg numeric := 0; v_ig numeric := 0; v_raw numeric; v_tot numeric; v_ro numeric;
  l jsonb; i int := 0; cu public.cfs_customers; v_jo uuid := nullif(p_invoice->>'job_order_id', '')::uuid; v_sac text := coalesce(nullif(p_invoice->>'sac', ''), '996711'); m text;
  v_amt numeric; v_rate numeric; v_lsac text; v_luom text; v_date date := coalesce(nullif(p_invoice->>'invoice_date', '')::date, (now() at time zone 'Asia/Kolkata')::date); v_due date;
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.'; end if;
  if v_mode not in ('intra', 'inter', 'none') then raise exception 'GST type must be CGST+SGST, IGST or none.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The invoice has no lines.'; end if;
  if coalesce(btrim(p_invoice->>'invoice_no'), '') = '' then raise exception 'Type the invoice number.'; end if;
  select * into cu from public.cfs_customers where id = nullif(p_invoice->>'customer_id', '')::uuid and tenant_id = t;
  if not found then raise exception 'The billing party must be picked from the customer master.'; end if;
  if v_jo is not null then
    for m in select c.name from public.cfs_charges c where c.tenant_id = t and c.mandatory and c.active
             and not exists (select 1 from jsonb_array_elements(p_lines) x where x->>'charge_code' = c.code) loop
      raise exception 'The mandatory charge % must be on the invoice.', m;
    end loop;
  end if;
  -- totals per line, GST rate from the charge master
  for l in select * from jsonb_array_elements(p_lines) loop
    v_amt := round(coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), 2);
    select coalesce(c.gst_rate, 18) into v_rate from public.cfs_charges c where c.tenant_id = t and c.code = nullif(l->>'charge_code', '');
    v_rate := case when v_mode = 'none' then 0 else coalesce(v_rate, 18) end;
    v_sub := v_sub + v_amt;
    if v_mode = 'intra' then v_cg := v_cg + round(v_amt * v_rate / 200, 2); v_sg := v_sg + round(v_amt * v_rate / 200, 2);
    elsif v_mode = 'inter' then v_ig := v_ig + round(v_amt * v_rate / 100, 2); end if;
  end loop;
  v_raw := v_sub + v_cg + v_sg + v_ig; v_tot := round(v_raw, 0); v_ro := v_tot - v_raw;
  v_due := v_date + coalesce(cu.payment_terms, 0);
  perform set_config('cfs.inv_rpc', '1', true);
  if v_id is null then
    insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, invoice_date, job_order_id, lot_id, customer_id, customer_name, customer_gstin, customer_address, customer_pan, customer_state, place_of_supply, bl_no, sac, gst_mode,
      subtotal, cgst, sgst, igst, round_off, total, due_date, proforma_no, irn, remarks, status, created_by_name, cha_name, consignee_name, rcm, payment_mode, igm_no, igm_date, item_no, boe_no, boe_date, vessel, line_name, item_desc)
    values (t, p_invoice->>'partner_code', btrim(p_invoice->>'invoice_no'), v_date, v_jo, nullif(p_invoice->>'lot_id', '')::uuid, cu.id,
      coalesce(nullif(btrim(cu.legal_name), ''), cu.name), cu.gstin, cu.address, cu.pan, cu.state, p_invoice->>'place_of_supply', p_invoice->>'bl_no', v_sac, v_mode, v_sub, v_cg, v_sg, v_ig, v_ro, v_tot, v_due, nullif(btrim(p_invoice->>'proforma_no'), ''),
      nullif(p_invoice->>'irn', ''), nullif(p_invoice->>'remarks', ''), 'draft', p_invoice->>'created_by_name',
      nullif(p_invoice->>'cha_name', ''), nullif(p_invoice->>'consignee_name', ''), coalesce(nullif(p_invoice->>'rcm', ''), 'No'), coalesce(nullif(p_invoice->>'payment_mode', ''), 'NEFT/RTGS'),
      nullif(p_invoice->>'igm_no', ''), nullif(p_invoice->>'igm_date', '')::date, nullif(p_invoice->>'item_no', ''), nullif(p_invoice->>'boe_no', ''), nullif(p_invoice->>'boe_date', '')::date, nullif(p_invoice->>'vessel', ''), nullif(p_invoice->>'line_name', ''), nullif(p_invoice->>'item_desc', ''))
    returning id into v_id;
  else
    if not exists (select 1 from public.cfs_invoices where id = v_id and tenant_id = t and status = 'draft' and deleted_at is null) then raise exception 'Only a draft can be saved again.'; end if;
    update public.cfs_invoices set invoice_no = btrim(p_invoice->>'invoice_no'), invoice_date = v_date, gst_mode = v_mode, subtotal = v_sub, cgst = v_cg, sgst = v_sg, igst = v_ig, round_off = v_ro, total = v_tot, due_date = v_due,
      proforma_no = nullif(btrim(p_invoice->>'proforma_no'), ''),
      customer_id = cu.id, customer_name = coalesce(nullif(btrim(cu.legal_name), ''), cu.name), customer_gstin = cu.gstin, customer_address = cu.address, customer_pan = cu.pan, customer_state = cu.state, sac = v_sac,
      irn = nullif(p_invoice->>'irn', ''), remarks = nullif(p_invoice->>'remarks', ''), place_of_supply = p_invoice->>'place_of_supply', needs_refresh = false,
      cha_name = nullif(p_invoice->>'cha_name', ''), consignee_name = nullif(p_invoice->>'consignee_name', ''), rcm = coalesce(nullif(p_invoice->>'rcm', ''), 'No'), payment_mode = coalesce(nullif(p_invoice->>'payment_mode', ''), 'NEFT/RTGS'),
      igm_no = nullif(p_invoice->>'igm_no', ''), igm_date = nullif(p_invoice->>'igm_date', '')::date, item_no = nullif(p_invoice->>'item_no', ''), boe_no = nullif(p_invoice->>'boe_no', ''), boe_date = nullif(p_invoice->>'boe_date', '')::date,
      vessel = nullif(p_invoice->>'vessel', ''), line_name = nullif(p_invoice->>'line_name', ''), item_desc = nullif(p_invoice->>'item_desc', '') where id = v_id;
    delete from public.cfs_invoice_lines where invoice_id = v_id;
    delete from public.cfs_invoice_containers where invoice_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    v_amt := round(coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), 2);
    select coalesce(c.gst_rate, 18), c.sac, c.uom into v_rate, v_lsac, v_luom from public.cfs_charges c where c.tenant_id = t and c.code = nullif(l->>'charge_code', '');
    if not found then v_rate := 18; v_lsac := null; v_luom := null; end if;
    v_rate := case when v_mode = 'none' then 0 else coalesce(v_rate, 18) end;
    insert into public.cfs_invoice_lines (tenant_id, invoice_id, sr, description, container_id, container_no, sac, uom, qty, rate, amount, gst_rate, cgst, sgst, igst, tariff_note, charge_code)
    values (t, v_id, i, l->>'description', nullif(l->>'container_id', '')::uuid, nullif(l->>'container_no', ''), coalesce(nullif(l->>'sac', ''), v_lsac, v_sac), coalesce(nullif(l->>'uom', ''), v_luom, 'NOS'),
      coalesce((l->>'qty')::numeric, 1), coalesce((l->>'rate')::numeric, 0), v_amt, v_rate,
      case when v_mode = 'intra' then round(v_amt * v_rate / 200, 2) else 0 end, case when v_mode = 'intra' then round(v_amt * v_rate / 200, 2) else 0 end,
      case when v_mode = 'inter' then round(v_amt * v_rate / 100, 2) else 0 end, nullif(l->>'note', ''), nullif(l->>'charge_code', ''));
  end loop;
  i := 0;
  for l in select * from jsonb_array_elements(coalesce(p_containers, '[]')) loop
    i := i + 1;
    insert into public.cfs_invoice_containers (tenant_id, invoice_id, sr, container_id, container_no, size, cargo, scan_type, examine, weight, gate_in, storage_from, storage_to, total_days, storage_charges)
    values (t, v_id, i, nullif(l->>'container_id', '')::uuid, l->>'container_no', l->>'size', l->>'cargo', l->>'scan_type', l->>'examine', nullif(l->>'weight', '')::numeric, nullif(l->>'gate_in', '')::date,
      nullif(l->>'storage_from', '')::date, nullif(l->>'storage_to', '')::date, nullif(l->>'total_days', '')::int, coalesce((l->>'storage_charges')::numeric, 0));
  end loop;
  perform set_config('cfs.inv_rpc', '', true);
  return v_id;
end $$;
revoke all on function public.cfs_save_invoice(jsonb, jsonb, jsonb) from public, anon; grant execute on function public.cfs_save_invoice(jsonb, jsonb, jsonb) to authenticated;

-- Issue (Proforma -> Tax invoice): totals must still add up, round-off included.
create or replace function public.cfs_issue_invoice(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); inv public.cfs_invoices;
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.'; end if;
  select * into inv from public.cfs_invoices where id = p_id and tenant_id = t and status = 'draft' and deleted_at is null;
  if not found then raise exception 'Only a draft can be issued.'; end if;
  if inv.total <> (select coalesce(sum(amount), 0) from public.cfs_invoice_lines where invoice_id = p_id) + inv.cgst + inv.sgst + inv.igst + inv.round_off then raise exception 'The lines no longer add up to the total. Save the draft again.'; end if;
  perform set_config('cfs.inv_issue', '1', true);
  update public.cfs_invoices set status = 'issued' where id = p_id;
  perform set_config('cfs.inv_issue', '', true);
  if inv.job_order_id is not null then
    update public.cfs_job_orders set invoiced = true where id = inv.job_order_id;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (t, inv.job_order_id, 'invoiced', 'Invoice ' || inv.invoice_no || ' issued', (select name from public.profiles where id = auth.uid()));
  end if;
end $$;
revoke all on function public.cfs_issue_invoice(uuid) from public, anon; grant execute on function public.cfs_issue_invoice(uuid) to authenticated;

-- Admin deletes a draft with a reason (RKS delete_invoice): kept, hidden, restorable. Its number is freed for reuse.
create or replace function public.cfs_delete_invoice(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); inv public.cfs_invoices;
begin
  if not (public.is_admin() and public.cfs_ok(t, 'cfs.invoices.view')) then raise exception 'Only an Admin can delete a draft.'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is needed to delete a draft.'; end if;
  select * into inv from public.cfs_invoices where id = p_id and tenant_id = t;
  if not found then raise exception 'Invoice not found.'; end if;
  if inv.status <> 'draft' then raise exception 'Only a draft can be deleted. An issued invoice is cancelled with a reason or corrected with a note.'; end if;
  if inv.deleted_at is not null then raise exception 'This draft is already deleted.'; end if;
  if exists (select 1 from public.cfs_receipts r where r.invoice_id = p_id and r.voided_at is null) then raise exception 'A payment is recorded on this draft. Void the payment first.'; end if;
  perform set_config('cfs.inv_rpc', '1', true);
  update public.cfs_invoices set deleted_at = now(), deleted_by_name = (select name from public.profiles where id = auth.uid()), delete_reason = btrim(p_reason),
    deleted_invoice_no = invoice_no, invoice_no = invoice_no || ' (deleted ' || left(id::text, 6) || ')' where id = p_id;
  perform set_config('cfs.inv_rpc', '', true);
end $$;
revoke all on function public.cfs_delete_invoice(uuid, text) from public, anon; grant execute on function public.cfs_delete_invoice(uuid, text) to authenticated;

create or replace function public.cfs_restore_invoice(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); inv public.cfs_invoices;
begin
  if not (public.is_admin() and public.cfs_ok(t, 'cfs.invoices.view')) then raise exception 'Only an Admin can restore a draft.'; end if;
  select * into inv from public.cfs_invoices where id = p_id and tenant_id = t and deleted_at is not null;
  if not found then raise exception 'Deleted draft not found.'; end if;
  if exists (select 1 from public.cfs_invoices where tenant_id = t and partner_code = inv.partner_code and invoice_no = inv.deleted_invoice_no and id <> p_id) then
    raise exception 'Number % is now used by another invoice. Restore is not possible until that number is free.', inv.deleted_invoice_no;
  end if;
  perform set_config('cfs.inv_rpc', '1', true);
  update public.cfs_invoices set deleted_at = null, deleted_by_name = null, delete_reason = null, invoice_no = inv.deleted_invoice_no, deleted_invoice_no = null where id = p_id;
  perform set_config('cfs.inv_rpc', '', true);
end $$;
revoke all on function public.cfs_restore_invoice(uuid) from public, anon; grant execute on function public.cfs_restore_invoice(uuid) to authenticated;

-- ===================================================================================================== 2. credit and debit notes with lines
alter table public.cfs_notes
  add column if not exists reason_code text,
  add column if not exists gst_mode text not null default 'intra',
  add column if not exists cgst numeric not null default 0, add column if not exists sgst numeric not null default 0, add column if not exists igst numeric not null default 0,
  add column if not exists total numeric not null default 0,
  add column if not exists party_name text, add column if not exists party_gstin text, add column if not exists party_address text, add column if not exists party_state text, add column if not exists place_of_supply text,
  add column if not exists remarks text;
update public.cfs_notes set total = amount + gst where total = 0;

create table if not exists public.cfs_note_lines (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), note_id uuid not null references public.cfs_notes(id),
  sr int not null, charge_code text, description text not null, sac text, uom text not null default 'NOS',
  qty numeric not null default 1, rate numeric not null default 0, amount numeric not null default 0, gst_rate numeric not null default 18,
  cgst numeric not null default 0, sgst numeric not null default 0, igst numeric not null default 0
);
create index if not exists cfs_notel_note on public.cfs_note_lines (tenant_id, note_id);
select public.cfs_wire('cfs_note_lines', 'cfs.notes');

-- note lines change only through cfs_save_note, and only while the note is pending
create or replace function public.cfs_note_line_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare st text;
begin
  if coalesce(current_setting('cfs.note_rpc', true), '') <> '1' then raise exception 'Note lines change only by saving the note.'; end if;
  select status into st from public.cfs_notes where id = coalesce(new.note_id, old.note_id);
  if st is distinct from 'pending' then raise exception 'A decided note cannot be changed.'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cfs_note_line_guard on public.cfs_note_lines;
create trigger cfs_note_line_guard before insert or update or delete on public.cfs_note_lines for each row execute function public.cfs_note_line_guard();

-- Save a note (RKS notes for a CFS). Against an issued sales invoice (bill-to copied from it) or a purchase bill (vendor copied).
-- A credit note against an invoice cannot take the invoice below zero: all its credit notes (pending and approved) stay within the invoice total.
create or replace function public.cfs_save_note(p_note jsonb, p_lines jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p_note->>'id', '')::uuid; v_kind text := p_note->>'kind'; inv public.cfs_invoices; bl public.cfs_bills;
  v_mode text; v_sub numeric := 0; v_cg numeric := 0; v_sg numeric := 0; v_ig numeric := 0; v_tot numeric; v_other numeric; l jsonb; i int := 0;
  v_amt numeric; v_rate numeric; v_lsac text; v_luom text; v_pc text; v_pname text; v_pgst text; v_paddr text; v_pstate text; v_pos text;
begin
  if not public.cfs_ok(t, 'cfs.notes.use') then raise exception 'Not allowed.'; end if;
  if v_kind not in ('credit', 'debit') then raise exception 'A note is a credit note or a debit note.'; end if;
  if coalesce(btrim(p_note->>'note_no'), '') = '' then raise exception 'Type the note number.'; end if;
  if coalesce(btrim(p_note->>'reason'), '') = '' then raise exception 'A reason is needed.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The note has no lines.'; end if;
  if nullif(p_note->>'invoice_id', '') is not null then
    select * into inv from public.cfs_invoices where id = (p_note->>'invoice_id')::uuid and tenant_id = t;
    if not found then raise exception 'Invoice not found.'; end if;
    if inv.status <> 'issued' then raise exception 'A note is raised against an issued invoice only.'; end if;
    v_mode := inv.gst_mode; v_pc := inv.partner_code; v_pname := inv.customer_name; v_pgst := inv.customer_gstin; v_paddr := inv.customer_address; v_pstate := inv.customer_state; v_pos := inv.place_of_supply;
  elsif nullif(p_note->>'bill_id', '') is not null then
    select * into bl from public.cfs_bills where id = (p_note->>'bill_id')::uuid and tenant_id = t;
    if not found then raise exception 'Bill not found.'; end if;
    v_mode := bl.gst_mode; v_pc := bl.partner_code; v_pname := bl.vendor_name;
    select gstin, state into v_pgst, v_pstate from public.cfs_vendors where id = bl.vendor_id;
  else raise exception 'Pick the invoice or the bill the note is against.'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_amt := round(coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), 2);
    if v_amt <= 0 then raise exception 'Every line needs a quantity and a rate above zero.'; end if;
    select coalesce(c.gst_rate, 18) into v_rate from public.cfs_charges c where c.tenant_id = t and c.code = nullif(l->>'charge_code', '');
    v_rate := case when v_mode = 'none' then 0 else coalesce(v_rate, 18) end;
    v_sub := v_sub + v_amt;
    if v_mode = 'intra' then v_cg := v_cg + round(v_amt * v_rate / 200, 2); v_sg := v_sg + round(v_amt * v_rate / 200, 2);
    elsif v_mode = 'inter' then v_ig := v_ig + round(v_amt * v_rate / 100, 2); end if;
  end loop;
  v_tot := v_sub + v_cg + v_sg + v_ig;
  if v_kind = 'credit' and inv.id is not null then
    select coalesce(sum(case when total > 0 then total else amount + gst end), 0) into v_other from public.cfs_notes
      where invoice_id = inv.id and kind = 'credit' and status <> 'rejected' and id is distinct from v_id;
    if v_other + v_tot > inv.total then raise exception 'Credit notes on % would come to % against an invoice of %. A credit note cannot take an invoice below zero.', inv.invoice_no, v_other + v_tot, inv.total; end if;
  end if;
  perform set_config('cfs.note_rpc', '1', true);
  if v_id is null then
    insert into public.cfs_notes (tenant_id, kind, note_no, note_date, invoice_id, bill_id, partner_code, amount, gst, total, reason, reason_code, gst_mode, cgst, sgst, igst,
      party_name, party_gstin, party_address, party_state, place_of_supply, remarks, created_by_name)
    values (t, v_kind, btrim(p_note->>'note_no'), coalesce(nullif(p_note->>'note_date', '')::date, (now() at time zone 'Asia/Kolkata')::date), inv.id, bl.id, v_pc, v_sub, v_cg + v_sg + v_ig, v_tot,
      btrim(p_note->>'reason'), nullif(p_note->>'reason_code', ''), coalesce(v_mode, 'intra'), v_cg, v_sg, v_ig, v_pname, v_pgst, v_paddr, v_pstate, v_pos, nullif(p_note->>'remarks', ''), (select name from public.profiles where id = auth.uid()))
    returning id into v_id;
  else
    if not exists (select 1 from public.cfs_notes where id = v_id and tenant_id = t and status = 'pending') then raise exception 'Only a pending note can be changed.'; end if;
    update public.cfs_notes set note_no = btrim(p_note->>'note_no'), note_date = coalesce(nullif(p_note->>'note_date', '')::date, note_date), amount = v_sub, gst = v_cg + v_sg + v_ig, total = v_tot,
      reason = btrim(p_note->>'reason'), reason_code = nullif(p_note->>'reason_code', ''), cgst = v_cg, sgst = v_sg, igst = v_ig, remarks = nullif(p_note->>'remarks', '') where id = v_id;
    delete from public.cfs_note_lines where note_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    v_amt := round(coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), 2);
    select coalesce(c.gst_rate, 18), c.sac, c.uom into v_rate, v_lsac, v_luom from public.cfs_charges c where c.tenant_id = t and c.code = nullif(l->>'charge_code', '');
    if not found then v_rate := 18; v_lsac := null; v_luom := null; end if;
    v_rate := case when v_mode = 'none' then 0 else coalesce(v_rate, 18) end;
    insert into public.cfs_note_lines (tenant_id, note_id, sr, charge_code, description, sac, uom, qty, rate, amount, gst_rate, cgst, sgst, igst)
    values (t, v_id, i, nullif(l->>'charge_code', ''), l->>'description', coalesce(nullif(l->>'sac', ''), v_lsac, '996711'), coalesce(nullif(l->>'uom', ''), v_luom, 'NOS'),
      coalesce((l->>'qty')::numeric, 1), coalesce((l->>'rate')::numeric, 0), v_amt, v_rate,
      case when v_mode = 'intra' then round(v_amt * v_rate / 200, 2) else 0 end, case when v_mode = 'intra' then round(v_amt * v_rate / 200, 2) else 0 end,
      case when v_mode = 'inter' then round(v_amt * v_rate / 100, 2) else 0 end);
  end loop;
  perform set_config('cfs.note_rpc', '', true);
  return v_id;
end $$;
revoke all on function public.cfs_save_note(jsonb, jsonb) from public, anon; grant execute on function public.cfs_save_note(jsonb, jsonb) to authenticated;

-- ===================================================================================================== 3. purchase bills: status, TDS, payments
alter table public.cfs_bills
  add column if not exists status text not null default 'entered',
  add column if not exists decided_by_name text, add column if not exists decided_at timestamptz, add column if not exists reject_reason text,
  add column if not exists tds_section text, add column if not exists tds_rate numeric not null default 0, add column if not exists tds_amount numeric not null default 0,
  add column if not exists net_payable numeric not null default 0;
alter table public.cfs_bills drop constraint if exists cfs_bills_status_chk;
alter table public.cfs_bills add constraint cfs_bills_status_chk check (status in ('entered', 'approved', 'rejected'));
-- bills entered before 2440 had no approval step: they count as approved
alter table public.cfs_bills disable trigger cfs_closed_guard;
update public.cfs_bills set status = 'approved', net_payable = total where created_at < now() and status = 'entered' and net_payable = 0;
alter table public.cfs_bills enable trigger cfs_closed_guard;

create table if not exists public.cfs_bill_payments (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), bill_id uuid not null references public.cfs_bills(id),
  paid_on date not null, mode text not null default 'NEFT/RTGS' check (mode in ('NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other')),
  reference text, amount numeric not null check (amount > 0), note text,
  voided_at timestamptz, void_reason text,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now()
);
create index if not exists cfs_billpay_bill on public.cfs_bill_payments (tenant_id, bill_id);
select public.cfs_wire('cfs_bill_payments', 'cfs.bills');
-- a bill paid before 2440 keeps its paid amount as one carried-over payment
select set_config('cfs.bill_carry', '1', true);
insert into public.cfs_bill_payments (tenant_id, bill_id, paid_on, mode, amount, note, created_by_name)
select b.tenant_id, b.id, coalesce(b.paid_on, b.bill_date), 'Other', b.paid_amount, 'Paid before payments were recorded one by one', 'System'
  from public.cfs_bills b where b.paid_amount > 0 and not exists (select 1 from public.cfs_bill_payments p where p.bill_id = b.id);
select set_config('cfs.bill_carry', '', true);

create or replace function public.cfs_bill_payment_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare b public.cfs_bills; v_paid numeric;
begin
  if tg_op = 'INSERT' then
    select * into b from public.cfs_bills where id = new.bill_id and tenant_id = new.tenant_id;
    if not found then raise exception 'Bill not found.'; end if;
    if b.status <> 'approved' and coalesce(current_setting('cfs.bill_carry', true), '') <> '1' then raise exception 'A bill is paid only after it is approved.'; end if;
    if new.paid_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The payment date cannot be in the future.'; end if;
    select coalesce(sum(amount), 0) into v_paid from public.cfs_bill_payments where bill_id = new.bill_id and voided_at is null;
    if v_paid + new.amount > greatest(b.net_payable, 0) + 0.5 and coalesce(current_setting('cfs.bill_carry', true), '') <> '1' then raise exception 'This payment is more than the balance of the bill (% left).', greatest(b.net_payable, 0) - v_paid; end if;
    new.voided_at := null; new.void_reason := null;
    new.created_by_name := coalesce(new.created_by_name, (select name from public.profiles where id = auth.uid()));
  else
    if (to_jsonb(new) - array['voided_at', 'void_reason']) <> (to_jsonb(old) - array['voided_at', 'void_reason']) then raise exception 'A payment is never edited: void it with a reason and record it again.'; end if;
    if old.voided_at is not null then raise exception 'This payment is already voided.'; end if;
    if new.voided_at is not null and coalesce(btrim(new.void_reason), '') = '' then raise exception 'A reason is needed to void a payment.'; end if;
  end if;
  return new;
end $$;
drop trigger if exists cfs_bill_payment_before on public.cfs_bill_payments;
create trigger cfs_bill_payment_before before insert or update on public.cfs_bill_payments for each row execute function public.cfs_bill_payment_before();

create or replace function public.cfs_bill_payments_sync() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_bill uuid := coalesce(new.bill_id, old.bill_id); v_sum numeric; v_last date;
begin
  select coalesce(sum(amount), 0), max(paid_on) into v_sum, v_last from public.cfs_bill_payments where bill_id = v_bill and voided_at is null;
  update public.cfs_bills set paid_amount = v_sum, paid_on = v_last where id = v_bill;
  return null;
end $$;
drop trigger if exists cfs_bill_payments_sync on public.cfs_bill_payments;
create trigger cfs_bill_payments_sync after insert or update on public.cfs_bill_payments for each row execute function public.cfs_bill_payments_sync();

-- Save a bill: as 0411, plus TDS from the vendor (on the taxable value) and the status rule: an approved bill is frozen; saving a rejected bill sends it back for approval.
create or replace function public.cfs_save_bill(p_bill jsonb, p_lines jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p_bill->>'id', '')::uuid; v_mode text := coalesce(nullif(p_bill->>'gst_mode', ''), 'intra');
  v_sub numeric := 0; v_gst numeric := 0; v_cg numeric := 0; v_sg numeric := 0; v_ig numeric := 0; l jsonb; i int := 0; vd public.cfs_vendors; v_name text; v_jo uuid := nullif(p_bill->>'job_order_id', '')::uuid;
  v_pc text; v_amt numeric; v_g numeric; v_tds numeric := 0; v_rate numeric := 0; v_sec text; st text;
begin
  if not public.cfs_ok(t, 'cfs.bills.use') then raise exception 'Not allowed.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The bill has no lines.'; end if;
  if coalesce(btrim(p_bill->>'bill_no'), '') = '' then raise exception 'The vendor''s bill number is needed.'; end if;
  if v_mode not in ('intra', 'inter', 'none') then raise exception 'GST type must be CGST+SGST, IGST or none.'; end if;
  select * into vd from public.cfs_vendors where id = nullif(p_bill->>'vendor_id', '')::uuid and tenant_id = t;
  v_name := coalesce(nullif(btrim(vd.legal_name), ''), vd.name, nullif(btrim(p_bill->>'vendor_name'), ''));
  if v_name is null then raise exception 'Pick the vendor.'; end if;
  if v_jo is not null then select partner_code into v_pc from public.cfs_job_orders where id = v_jo and tenant_id = t; if not found then raise exception 'Job order not found.'; end if; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_amt := round(coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), 2);
    v_g := case when v_mode = 'none' then 0 else round(v_amt * coalesce((l->>'gst_rate')::numeric, 18) / 100, 2) end;
    v_sub := v_sub + v_amt; v_gst := v_gst + v_g;
  end loop;
  if v_mode = 'intra' then v_cg := round(v_gst / 2, 2); v_sg := v_gst - v_cg; elsif v_mode = 'inter' then v_ig := v_gst; end if;
  -- TDS: the screen may lower or clear it (the vendor's rate is the default); it is worked out on the taxable value
  v_rate := coalesce(nullif(p_bill->>'tds_rate', '')::numeric, vd.tds_pct, 0);
  v_sec := coalesce(nullif(p_bill->>'tds_section', ''), vd.tds_section);
  if v_rate < 0 or v_rate > 30 then raise exception 'TDS rate must be between 0 and 30%%.'; end if;
  v_tds := round(v_sub * v_rate / 100, 0);
  if v_id is null then
    insert into public.cfs_bills (tenant_id, bill_no, bill_date, vendor_id, vendor_name, job_order_id, partner_code, description, subtotal, gst, total, due_date, created_by_name, gst_mode, cgst, sgst, igst,
      status, tds_section, tds_rate, tds_amount, net_payable)
    values (t, btrim(p_bill->>'bill_no'), coalesce((p_bill->>'bill_date')::date, current_date), vd.id, v_name, v_jo, v_pc, nullif(p_bill->>'description', ''), v_sub, v_gst, v_sub + v_gst, nullif(p_bill->>'due_date', '')::date, p_bill->>'created_by_name', v_mode, v_cg, v_sg, v_ig,
      'entered', v_sec, v_rate, v_tds, v_sub + v_gst - v_tds)
    returning id into v_id;
  else
    select status into st from public.cfs_bills where id = v_id and tenant_id = t;
    if not found then raise exception 'Bill not found.'; end if;
    if st = 'approved' then raise exception 'An approved bill cannot be changed. Raise a note against it.'; end if;
    if exists (select 1 from public.cfs_bills where id = v_id and paid_amount > 0) then raise exception 'A bill with a payment recorded cannot be changed.'; end if;
    update public.cfs_bills set bill_no = btrim(p_bill->>'bill_no'), bill_date = coalesce((p_bill->>'bill_date')::date, bill_date), vendor_id = vd.id, vendor_name = v_name, job_order_id = v_jo, partner_code = v_pc,
      description = nullif(p_bill->>'description', ''), subtotal = v_sub, gst = v_gst, total = v_sub + v_gst, due_date = nullif(p_bill->>'due_date', '')::date, gst_mode = v_mode, cgst = v_cg, sgst = v_sg, igst = v_ig,
      status = 'entered', reject_reason = null, decided_at = null, decided_by_name = null, tds_section = v_sec, tds_rate = v_rate, tds_amount = v_tds, net_payable = v_sub + v_gst - v_tds, updated_at = now() where id = v_id;
    delete from public.cfs_bill_lines where bill_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1; v_amt := round(coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), 2);
    insert into public.cfs_bill_lines (tenant_id, bill_id, sr, charge_id, charge_code, description, container_id, container_no, sac, qty, rate, amount, gst_rate, gst_amount)
    values (t, v_id, i, nullif(l->>'charge_id', '')::uuid, nullif(l->>'charge_code', ''), l->>'description', nullif(l->>'container_id', '')::uuid, nullif(l->>'container_no', ''), coalesce(nullif(l->>'sac', ''), '996711'),
      coalesce((l->>'qty')::numeric, 1), coalesce((l->>'rate')::numeric, 0), v_amt, coalesce((l->>'gst_rate')::numeric, 18), case when v_mode = 'none' then 0 else round(v_amt * coalesce((l->>'gst_rate')::numeric, 18) / 100, 2) end);
  end loop;
  return v_id;
end $$;
revoke all on function public.cfs_save_bill(jsonb, jsonb) from public, anon; grant execute on function public.cfs_save_bill(jsonb, jsonb) to authenticated;

-- Approve or reject a bill (RKS purchase invoice approval). Approvals tick; never your own bill.
create or replace function public.cfs_decide_bill(p_id uuid, p_decision text, p_reason text default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); b public.cfs_bills;
begin
  if not public.cfs_ok(t, 'cfs.approvals.use') then raise exception 'Only someone holding the approvals tick can approve or reject a bill.'; end if;
  select * into b from public.cfs_bills where id = p_id and tenant_id = t;
  if not found then raise exception 'Bill not found.'; end if;
  if b.status <> 'entered' then raise exception 'This bill is already %.', b.status; end if;
  if b.created_by = auth.uid() and not public.is_admin() then raise exception 'You cannot approve or reject your own bill.'; end if;
  if p_decision = 'approve' then
    update public.cfs_bills set status = 'approved', decided_at = now(), decided_by_name = (select name from public.profiles where id = auth.uid()), updated_at = now() where id = p_id;
  elsif p_decision = 'reject' then
    if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is needed to reject a bill.'; end if;
    update public.cfs_bills set status = 'rejected', reject_reason = btrim(p_reason), decided_at = now(), decided_by_name = (select name from public.profiles where id = auth.uid()), updated_at = now() where id = p_id;
  else raise exception 'Decision must be approve or reject.'; end if;
end $$;
revoke all on function public.cfs_decide_bill(uuid, text, text) from public, anon; grant execute on function public.cfs_decide_bill(uuid, text, text) to authenticated;

-- ===================================================================================================== 4. charge master (RKS invoice items for a CFS)
alter table public.cfs_charges
  add column if not exists group_name text,
  add column if not exists uom text not null default 'NOS',
  add column if not exists default_rate numeric,
  add column if not exists applies_to text not null default 'both';
alter table public.cfs_charges drop constraint if exists cfs_charges_applies_chk;
alter table public.cfs_charges add constraint cfs_charges_applies_chk check (applies_to in ('sales', 'purchase', 'both'));

-- ===================================================================================================== 5. customer and vendor fields (RKS party fields a CFS needs)
alter table public.cfs_customers
  add column if not exists code text, add column if not exists gst_treatment text, add column if not exists tds_section text, add column if not exists msme_no text,
  add column if not exists firm_type text, add column if not exists iec text, add column if not exists contact_person text, add column if not exists notes text,
  add column if not exists updated_at timestamptz;
alter table public.cfs_vendors
  add column if not exists code text, add column if not exists legal_name text, add column if not exists pan text, add column if not exists address text, add column if not exists pincode text,
  add column if not exists gst_treatment text, add column if not exists firm_type text, add column if not exists contact_person text, add column if not exists payment_terms int,
  add column if not exists bank_name text, add column if not exists bank_account text, add column if not exists bank_ifsc text, add column if not exists notes text,
  add column if not exists updated_at timestamptz;

-- ===================================================================================================== 6. review after add, remove, merge
create or replace function public.cfs_master_added() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  -- a new entry is usable at once; when someone other than an Admin adds it, an Admin looks at it afterwards (RKS rks_master_add)
  new.added_at := coalesce(new.added_at, now());
  new.added_by_name := coalesce(new.added_by_name, (select name from public.profiles where id = auth.uid()));
  new.review_status := case when auth.uid() is not null and not public.is_admin() then 'review' else 'ok' end;
  return new;
end $$;

do $$ declare tb text; begin
  foreach tb in array array['cfs_customers', 'cfs_vendors', 'cfs_parties', 'cfs_lines', 'cfs_vessels', 'cfs_charges'] loop
    execute format('alter table public.%I add column if not exists review_status text not null default %L', tb, 'ok');
    execute format('alter table public.%I add column if not exists added_by_name text', tb);
    execute format('alter table public.%I add column if not exists added_at timestamptz', tb);
    execute format('alter table public.%I add column if not exists merged_into uuid', tb);
    execute format('drop trigger if exists %I on public.%I', tb || '_review', tb);
    execute format('create trigger %I before insert on public.%I for each row execute function public.cfs_master_added()', tb || '_review', tb);
  end loop;
end $$;


-- GST rate of a charge: only an Admin changes it (the audit trigger keeps who and when)
create or replace function public.cfs_charge_gst_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.gst_rate is distinct from old.gst_rate and not public.is_admin() then raise exception 'Only an Admin can change the GST rate of a charge.'; end if;
  if new.review_status is distinct from old.review_status and coalesce(current_setting('cfs.master_rpc', true), '') <> '1' then raise exception 'The review mark changes only through Approve or Decline.'; end if;
  return new;
end $$;
drop trigger if exists cfs_charge_gst_guard on public.cfs_charges;
create trigger cfs_charge_gst_guard before update on public.cfs_charges for each row execute function public.cfs_charge_gst_guard();

-- the review mark is not editable by hand on the other masters either
create or replace function public.cfs_master_review_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if (new.review_status is distinct from old.review_status or new.merged_into is distinct from old.merged_into) and coalesce(current_setting('cfs.master_rpc', true), '') <> '1' then
    raise exception 'The review mark changes only through Approve or Decline.';
  end if;
  if to_jsonb(new) ? 'updated_at' then new := jsonb_populate_record(new, jsonb_build_object('updated_at', now())); end if;
  return new;
end $$;
do $$ declare tb text; begin
  foreach tb in array array['cfs_customers', 'cfs_vendors', 'cfs_parties', 'cfs_lines', 'cfs_vessels'] loop
    execute format('drop trigger if exists %I on public.%I', tb || '_review_guard', tb);
    execute format('create trigger %I before update on public.%I for each row execute function public.cfs_master_review_guard()', tb || '_review_guard', tb);
  end loop;
end $$;

-- How many records use a master row (shown before Remove and Merge)
create or replace function public.cfs_master_uses(p_table text, p_id uuid) returns int language plpgsql stable security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); n int := 0; v_name text; v_code text;
begin
  if not public.cfs_ok(t, 'cfs.masters.view') then raise exception 'Not allowed.'; end if;
  if p_table = 'cfs_customers' then
    select count(*) into n from (select id from public.cfs_job_orders where customer_id = p_id union all select id from public.cfs_invoices where customer_id = p_id union all select id from public.cfs_tariffs where customer_id = p_id) x;
  elsif p_table = 'cfs_vendors' then select count(*) into n from public.cfs_bills where vendor_id = p_id;
  elsif p_table = 'cfs_parties' then
    select name into v_name from public.cfs_parties where id = p_id and tenant_id = t;
    select count(*) into n from public.cfs_job_orders where tenant_id = t and (lower(cha) = lower(v_name) or lower(consignee) = lower(v_name) or lower(shipper) = lower(v_name));
  elsif p_table = 'cfs_lines' then
    select name into v_name from public.cfs_lines where id = p_id and tenant_id = t;
    select count(*) into n from public.cfs_job_orders where tenant_id = t and lower(line) = lower(v_name);
  elsif p_table = 'cfs_vessels' then
    select name into v_name from public.cfs_vessels where id = p_id and tenant_id = t;
    select count(*) into n from public.cfs_job_orders where tenant_id = t and lower(vessel) = lower(v_name);
  elsif p_table = 'cfs_charges' then
    select code into v_code from public.cfs_charges where id = p_id and tenant_id = t;
    select count(*) into n from (select id from public.cfs_invoice_lines where tenant_id = t and charge_code = v_code union all select id from public.cfs_bill_lines where tenant_id = t and charge_code = v_code
      union all select id from public.cfs_note_lines where tenant_id = t and charge_code = v_code union all select id from public.cfs_tariff_addons where tenant_id = t and code = v_code) x;
  else raise exception 'Unknown master.'; end if;
  return n;
end $$;
revoke all on function public.cfs_master_uses(text, uuid) from public, anon; grant execute on function public.cfs_master_uses(text, uuid) to authenticated;

-- Remove (RKS master_delete): a row nobody uses is deleted; a row in use is deactivated. Admin, with a reason; the audit trigger keeps the row as it was.
create or replace function public.cfs_master_remove(p_table text, p_id uuid, p_reason text) returns text language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); n int;
begin
  if not (public.is_admin() and public.cfs_ok(t, 'cfs.masters.view')) then raise exception 'Only an Admin can remove a master entry.'; end if;
  if p_table not in ('cfs_customers', 'cfs_vendors', 'cfs_parties', 'cfs_lines', 'cfs_vessels', 'cfs_charges') then raise exception 'Unknown master.'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is needed.'; end if;
  execute format('select 1 from public.%I where id = $1 and tenant_id = $2', p_table) using p_id, t;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'Entry not found.'; end if;
  n := public.cfs_master_uses(p_table, p_id);
  perform set_config('cfs.master_rpc', '1', true);
  if n = 0 then
    execute format('delete from public.%I where id = $1 and tenant_id = $2', p_table) using p_id, t;
    perform set_config('cfs.master_rpc', '', true);
    return 'deleted';
  end if;
  if p_table in ('cfs_customers', 'cfs_vendors') then execute format('update public.%I set status = %L, review_status = %L where id = $1', p_table, 'Inactive', 'ok') using p_id;
  else execute format('update public.%I set active = false, review_status = %L where id = $1', p_table, 'ok') using p_id; end if;
  perform set_config('cfs.master_rpc', '', true);
  return 'deactivated';
end $$;
revoke all on function public.cfs_master_remove(text, uuid, text) from public, anon; grant execute on function public.cfs_master_remove(text, uuid, text) to authenticated;

-- Approve or decline a new entry (RKS approve-after-add). Decline removes it (or deactivates it if it is already used).
create or replace function public.cfs_master_review(p_table text, p_id uuid, p_decision text, p_reason text default null) returns text language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id();
begin
  if not (public.is_admin() and public.cfs_ok(t, 'cfs.masters.view')) then raise exception 'Only an Admin approves new master entries.'; end if;
  if p_table not in ('cfs_customers', 'cfs_vendors', 'cfs_parties', 'cfs_lines', 'cfs_vessels', 'cfs_charges') then raise exception 'Unknown master.'; end if;
  if p_decision = 'approve' then
    perform set_config('cfs.master_rpc', '1', true);
    execute format('update public.%I set review_status = %L where id = $1 and tenant_id = $2', p_table, 'ok') using p_id, t;
    perform set_config('cfs.master_rpc', '', true);
    return 'approved';
  elsif p_decision = 'decline' then
    return public.cfs_master_remove(p_table, p_id, coalesce(nullif(btrim(p_reason), ''), 'Declined by Admin'));
  end if;
  raise exception 'Decision must be approve or decline.';
end $$;
revoke all on function public.cfs_master_review(text, uuid, text, text) from public, anon; grant execute on function public.cfs_master_review(text, uuid, text, text) to authenticated;

-- Merge duplicates (RKS party merge): everything on the duplicate moves to the one kept; the duplicate is deactivated and points to the one kept. Admin only.
-- Issued invoices keep the name printed on them; only their link to the master moves. Records on closed job orders stay as they are (closed jobs are frozen).
create or replace function public.cfs_master_merge(p_table text, p_keep uuid, p_drop uuid) returns int language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); n int := 0; k int;
begin
  if not (public.is_admin() and public.cfs_ok(t, 'cfs.masters.view')) then raise exception 'Only an Admin can merge master entries.'; end if;
  if p_keep = p_drop then raise exception 'Pick two different entries.'; end if;
  if p_table = 'cfs_customers' then
    if (select count(*) from public.cfs_customers where id in (p_keep, p_drop) and tenant_id = t) <> 2 then raise exception 'Entry not found.'; end if;
    update public.cfs_job_orders set customer_id = p_keep where customer_id = p_drop and tenant_id = t and not closed; get diagnostics k = row_count; n := n + k;
    perform set_config('cfs.inv_rpc', '1', true);
    update public.cfs_invoices i set customer_id = p_keep where i.customer_id = p_drop and i.tenant_id = t
      and not exists (select 1 from public.cfs_job_orders o where o.id = i.job_order_id and o.closed); get diagnostics k = row_count; n := n + k;
    perform set_config('cfs.inv_rpc', '', true);
    update public.cfs_tariffs set customer_id = p_keep where customer_id = p_drop and tenant_id = t; get diagnostics k = row_count; n := n + k;
    perform set_config('cfs.master_rpc', '1', true);
    update public.cfs_customers set status = 'Inactive', merged_into = p_keep, review_status = 'ok' where id = p_drop;
    perform set_config('cfs.master_rpc', '', true);
  elsif p_table = 'cfs_vendors' then
    if (select count(*) from public.cfs_vendors where id in (p_keep, p_drop) and tenant_id = t) <> 2 then raise exception 'Entry not found.'; end if;
    update public.cfs_bills b set vendor_id = p_keep where b.vendor_id = p_drop and b.tenant_id = t
      and not exists (select 1 from public.cfs_job_orders o where o.id = b.job_order_id and o.closed); get diagnostics k = row_count; n := n + k;
    perform set_config('cfs.master_rpc', '1', true);
    update public.cfs_vendors set status = 'Inactive', merged_into = p_keep, review_status = 'ok' where id = p_drop;
    perform set_config('cfs.master_rpc', '', true);
  else raise exception 'Merge is for customers and vendors.'; end if;
  return n;
end $$;
revoke all on function public.cfs_master_merge(text, uuid, uuid) from public, anon; grant execute on function public.cfs_master_merge(text, uuid, uuid) to authenticated;

-- the masters tick now means add, edit and remove (Zoho refresh stays off until Zoho is connected)
update public.access_catalogue set label = 'Masters: add, edit and merge' where key = 'cfs.masters.use';

commit;
