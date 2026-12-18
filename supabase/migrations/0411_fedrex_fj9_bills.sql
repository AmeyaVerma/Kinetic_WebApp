-- 0411 Fedrex FJ9: purchase bills get the same line structure as sales invoices: lines from the charge master (charge, qty, rate, GST), the vendor's own bill number and date,
-- a link to the job order and to a container per line, and the GST split (CGST+SGST or IGST). Totals are worked out here, never trusted from the screen.
-- Bills already entered keep their single total and have no lines. cfs_* only.

alter table public.cfs_bills add column if not exists gst_mode text not null default 'intra', add column if not exists cgst numeric not null default 0, add column if not exists sgst numeric not null default 0, add column if not exists igst numeric not null default 0;
alter table public.cfs_bills drop constraint if exists cfs_bills_gst_mode_chk;
alter table public.cfs_bills add constraint cfs_bills_gst_mode_chk check (gst_mode in ('intra', 'inter', 'none'));

create table if not exists public.cfs_bill_lines (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), bill_id uuid not null references public.cfs_bills(id),
  sr int not null, charge_id uuid references public.cfs_charges(id), charge_code text, description text not null, container_id uuid references public.cfs_containers(id), container_no text, sac text,
  qty numeric not null default 1, rate numeric not null default 0, amount numeric not null default 0, gst_rate numeric not null default 18, gst_amount numeric not null default 0
);
create index if not exists cfs_billl_bill on public.cfs_bill_lines (tenant_id, bill_id);
select public.cfs_wire('cfs_bill_lines', 'cfs.bills');
drop trigger if exists cfs_closed_guard on public.cfs_bill_lines;
create trigger cfs_closed_guard before insert or update or delete on public.cfs_bill_lines for each row execute function public.cfs_closed_child_guard();

create or replace function public.cfs_save_bill(p_bill jsonb, p_lines jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id(); v_id uuid := nullif(p_bill->>'id', '')::uuid; v_mode text := coalesce(nullif(p_bill->>'gst_mode', ''), 'intra');
  v_sub numeric := 0; v_gst numeric := 0; v_cg numeric := 0; v_sg numeric := 0; v_ig numeric := 0; l jsonb; i int := 0; vd public.cfs_vendors; v_name text; v_jo uuid := nullif(p_bill->>'job_order_id', '')::uuid;
  v_pc text; v_amt numeric; v_g numeric;
begin
  if not public.cfs_ok(t, 'cfs.bills.use') then raise exception 'Not allowed.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'The bill has no lines.'; end if;
  if coalesce(btrim(p_bill->>'bill_no'), '') = '' then raise exception 'The vendor''s bill number is needed.'; end if;
  if v_mode not in ('intra', 'inter', 'none') then raise exception 'GST type must be CGST+SGST, IGST or none.'; end if;
  select * into vd from public.cfs_vendors where id = nullif(p_bill->>'vendor_id', '')::uuid and tenant_id = t;
  v_name := coalesce(vd.name, nullif(btrim(p_bill->>'vendor_name'), ''));
  if v_name is null then raise exception 'Pick the vendor.'; end if;
  if v_jo is not null then select partner_code into v_pc from public.cfs_job_orders where id = v_jo and tenant_id = t; if not found then raise exception 'Job order not found.'; end if; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_amt := coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0);
    v_g := case when v_mode = 'none' then 0 else round(v_amt * coalesce((l->>'gst_rate')::numeric, 18) / 100, 2) end;
    v_sub := v_sub + v_amt; v_gst := v_gst + v_g;
  end loop;
  if v_mode = 'intra' then v_cg := round(v_gst / 2, 2); v_sg := v_gst - v_cg; elsif v_mode = 'inter' then v_ig := v_gst; end if;
  if v_id is null then
    insert into public.cfs_bills (tenant_id, bill_no, bill_date, vendor_id, vendor_name, job_order_id, partner_code, description, subtotal, gst, total, due_date, created_by_name, gst_mode, cgst, sgst, igst)
    values (t, btrim(p_bill->>'bill_no'), coalesce((p_bill->>'bill_date')::date, current_date), vd.id, v_name, v_jo, v_pc, nullif(p_bill->>'description', ''), v_sub, v_gst, v_sub + v_gst, nullif(p_bill->>'due_date', '')::date, p_bill->>'created_by_name', v_mode, v_cg, v_sg, v_ig)
    returning id into v_id;
  else
    if not exists (select 1 from public.cfs_bills where id = v_id and tenant_id = t) then raise exception 'Bill not found.'; end if;
    if exists (select 1 from public.cfs_bills where id = v_id and paid_amount > 0) then raise exception 'A bill with a payment recorded cannot be changed.'; end if;
    update public.cfs_bills set bill_no = btrim(p_bill->>'bill_no'), bill_date = coalesce((p_bill->>'bill_date')::date, bill_date), vendor_id = vd.id, vendor_name = v_name, job_order_id = v_jo, partner_code = v_pc,
      description = nullif(p_bill->>'description', ''), subtotal = v_sub, gst = v_gst, total = v_sub + v_gst, due_date = nullif(p_bill->>'due_date', '')::date, gst_mode = v_mode, cgst = v_cg, sgst = v_sg, igst = v_ig, updated_at = now() where id = v_id;
    delete from public.cfs_bill_lines where bill_id = v_id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    i := i + 1; v_amt := coalesce((l->>'qty')::numeric, 1) * coalesce((l->>'rate')::numeric, 0);
    insert into public.cfs_bill_lines (tenant_id, bill_id, sr, charge_id, charge_code, description, container_id, container_no, sac, qty, rate, amount, gst_rate, gst_amount)
    values (t, v_id, i, nullif(l->>'charge_id', '')::uuid, nullif(l->>'charge_code', ''), l->>'description', nullif(l->>'container_id', '')::uuid, nullif(l->>'container_no', ''), coalesce(nullif(l->>'sac', ''), '996711'),
      coalesce((l->>'qty')::numeric, 1), coalesce((l->>'rate')::numeric, 0), v_amt, coalesce((l->>'gst_rate')::numeric, 18), case when v_mode = 'none' then 0 else round(v_amt * coalesce((l->>'gst_rate')::numeric, 18) / 100, 2) end);
  end loop;
  return v_id;
end $$;
revoke all on function public.cfs_save_bill(jsonb, jsonb) from public, anon; grant execute on function public.cfs_save_bill(jsonb, jsonb) to authenticated;
