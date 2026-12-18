-- 0410 Fedrex FJ6 + FJ7: sales invoice in the Fedrex Tax Invoice shape.
--  * billing party is picked from the customer master only (name, GSTIN, address, PAN, state are copied from the master by the server, never typed);
--  * CHA, consignee, vessel, line, IGM, item, BE, RCM and payment mode are saved on the invoice, so a printed invoice never changes afterwards;
--  * one line per service (qty = number of containers) plus a frozen container table (size, cargo, scan, examine, weight, gate-in, storage from/to, days, storage charges);
--  * the mandatory charges of the charge master (Weighment, Risk recovery, Fuel and congestion surcharge) must be on every invoice that belongs to a job order.
-- cfs_* only. The old two-argument cfs_save_invoice is replaced by a three-argument one (the third argument, containers, may be left out).

alter table public.cfs_invoices
  add column if not exists customer_pan text, add column if not exists customer_state text, add column if not exists cha_name text, add column if not exists consignee_name text,
  add column if not exists rcm text not null default 'No', add column if not exists payment_mode text not null default 'NEFT/RTGS',
  add column if not exists igm_no text, add column if not exists igm_date date, add column if not exists item_no text, add column if not exists boe_no text, add column if not exists boe_date date,
  add column if not exists vessel text, add column if not exists line_name text, add column if not exists item_desc text;
alter table public.cfs_invoice_lines add column if not exists charge_code text;

create table if not exists public.cfs_invoice_containers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), invoice_id uuid not null references public.cfs_invoices(id),
  sr int not null, container_id uuid references public.cfs_containers(id), container_no text not null, size text, cargo text, scan_type text, examine text, weight numeric,
  gate_in date, storage_from date, storage_to date, total_days int, storage_charges numeric not null default 0
);
create index if not exists cfs_invc_inv on public.cfs_invoice_containers (tenant_id, invoice_id);
select public.cfs_wire('cfs_invoice_containers', 'cfs.invoices');

-- container rows follow the same rule as lines: only while the invoice is a draft
create or replace function public.cfs_invoice_container_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare st text;
begin
  select status into st from public.cfs_invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if st is distinct from 'draft' and coalesce(current_setting('cfs.inv_rpc', true), '') <> '1' then raise exception 'The container table of an issued invoice is frozen.'; end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cfs_invoice_container_guard on public.cfs_invoice_containers;
create trigger cfs_invoice_container_guard before insert or update or delete on public.cfs_invoice_containers for each row execute function public.cfs_invoice_container_guard();

-- closed-job freeze also covers the new table
create or replace function public.cfs_closed_child_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j uuid; r record := coalesce(new, old);
begin
  if tg_table_name in ('cfs_invoice_lines', 'cfs_invoice_containers') then select job_order_id into j from public.cfs_invoices where id = r.invoice_id;
  elsif tg_table_name = 'cfs_bill_lines' then select job_order_id into j from public.cfs_bills where id = r.bill_id;
  else j := r.job_order_id; end if;
  if tg_op = 'UPDATE' and tg_table_name in ('cfs_invoices', 'cfs_bills')
     and (to_jsonb(new) - array['paid_amount', 'paid_on', 'updated_at']) = (to_jsonb(old) - array['paid_amount', 'paid_on', 'updated_at']) then return new; end if;
  if j is not null and exists (select 1 from public.cfs_job_orders o where o.id = j and o.closed) then
    raise exception 'This job order is closed: nothing on it can be changed. An Admin can reopen it with a reason.' using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists cfs_closed_guard on public.cfs_invoice_containers;
create trigger cfs_closed_guard before insert or update or delete on public.cfs_invoice_containers for each row execute function public.cfs_closed_child_guard();

drop function if exists public.cfs_save_invoice(jsonb, jsonb);
create or replace function public.cfs_save_invoice(p_invoice jsonb, p_lines jsonb, p_containers jsonb default '[]'::jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p_invoice->>'id', '')::uuid; v_sub numeric; v_mode text := coalesce(p_invoice->>'gst_mode', 'intra'); v_cg numeric := 0; v_sg numeric := 0; v_ig numeric := 0;
  l jsonb; i int := 0; cu public.cfs_customers; v_jo uuid := nullif(p_invoice->>'job_order_id', '')::uuid; v_sac text := coalesce(nullif(p_invoice->>'sac', ''), '996711'); m text;
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The invoice has no lines.'; end if;
  select * into cu from public.cfs_customers where id = nullif(p_invoice->>'customer_id', '')::uuid and tenant_id = t;
  if not found then raise exception 'The billing party must be picked from the customer master.'; end if;
  if v_jo is not null then
    for m in select c.name from public.cfs_charges c where c.tenant_id = t and c.mandatory and c.active
             and not exists (select 1 from jsonb_array_elements(p_lines) x where x->>'charge_code' = c.code) loop
      raise exception 'The mandatory charge % must be on the invoice.', m;
    end loop;
  end if;
  select coalesce(sum(coalesce((x->>'qty')::numeric, 1) * coalesce((x->>'rate')::numeric, 0)), 0) into v_sub from jsonb_array_elements(p_lines) x;
  if v_mode = 'intra' then v_cg := round(v_sub * 0.09, 2); v_sg := v_cg; elsif v_mode = 'inter' then v_ig := round(v_sub * 0.18, 2); end if;
  perform set_config('cfs.inv_rpc', '1', true);
  if v_id is null then
    insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, invoice_date, job_order_id, lot_id, customer_id, customer_name, customer_gstin, customer_address, customer_pan, customer_state, place_of_supply, bl_no, sac, gst_mode,
      subtotal, cgst, sgst, igst, total, irn, remarks, status, created_by_name, cha_name, consignee_name, rcm, payment_mode, igm_no, igm_date, item_no, boe_no, boe_date, vessel, line_name, item_desc)
    values (t, p_invoice->>'partner_code', btrim(p_invoice->>'invoice_no'), coalesce((p_invoice->>'invoice_date')::date, current_date), v_jo, nullif(p_invoice->>'lot_id', '')::uuid, cu.id,
      cu.name, cu.gstin, cu.address, cu.pan, cu.state, p_invoice->>'place_of_supply', p_invoice->>'bl_no', v_sac, v_mode, v_sub, v_cg, v_sg, v_ig, v_sub + v_cg + v_sg + v_ig, nullif(p_invoice->>'irn', ''), nullif(p_invoice->>'remarks', ''), 'draft', p_invoice->>'created_by_name',
      nullif(p_invoice->>'cha_name', ''), nullif(p_invoice->>'consignee_name', ''), coalesce(nullif(p_invoice->>'rcm', ''), 'No'), coalesce(nullif(p_invoice->>'payment_mode', ''), 'NEFT/RTGS'),
      nullif(p_invoice->>'igm_no', ''), nullif(p_invoice->>'igm_date', '')::date, nullif(p_invoice->>'item_no', ''), nullif(p_invoice->>'boe_no', ''), nullif(p_invoice->>'boe_date', '')::date, nullif(p_invoice->>'vessel', ''), nullif(p_invoice->>'line_name', ''), nullif(p_invoice->>'item_desc', ''))
    returning id into v_id;
  else
    if not exists (select 1 from public.cfs_invoices where id = v_id and tenant_id = t and status = 'draft') then raise exception 'Only a draft can be saved again.'; end if;
    update public.cfs_invoices set invoice_no = btrim(p_invoice->>'invoice_no'), invoice_date = coalesce((p_invoice->>'invoice_date')::date, invoice_date), gst_mode = v_mode, subtotal = v_sub, cgst = v_cg, sgst = v_sg, igst = v_ig, total = v_sub + v_cg + v_sg + v_ig,
      customer_id = cu.id, customer_name = cu.name, customer_gstin = cu.gstin, customer_address = cu.address, customer_pan = cu.pan, customer_state = cu.state, sac = v_sac,
      irn = nullif(p_invoice->>'irn', ''), remarks = nullif(p_invoice->>'remarks', ''), place_of_supply = p_invoice->>'place_of_supply', needs_refresh = false,
      cha_name = nullif(p_invoice->>'cha_name', ''), consignee_name = nullif(p_invoice->>'consignee_name', ''), rcm = coalesce(nullif(p_invoice->>'rcm', ''), 'No'), payment_mode = coalesce(nullif(p_invoice->>'payment_mode', ''), 'NEFT/RTGS'),
      igm_no = nullif(p_invoice->>'igm_no', ''), igm_date = nullif(p_invoice->>'igm_date', '')::date, item_no = nullif(p_invoice->>'item_no', ''), boe_no = nullif(p_invoice->>'boe_no', ''), boe_date = nullif(p_invoice->>'boe_date', '')::date,
      vessel = nullif(p_invoice->>'vessel', ''), line_name = nullif(p_invoice->>'line_name', ''), item_desc = nullif(p_invoice->>'item_desc', '') where id = v_id;
    delete from public.cfs_invoice_lines where invoice_id = v_id;
    delete from public.cfs_invoice_containers where invoice_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    insert into public.cfs_invoice_lines (tenant_id, invoice_id, sr, description, container_id, container_no, sac, qty, rate, amount, tariff_note, charge_code)
    values (t, v_id, i, l->>'description', nullif(l->>'container_id', '')::uuid, nullif(l->>'container_no', ''), coalesce(nullif(l->>'sac', ''), v_sac), coalesce((l->>'qty')::numeric, 1), coalesce((l->>'rate')::numeric, 0),
      coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0), nullif(l->>'note', ''), nullif(l->>'charge_code', ''));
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
