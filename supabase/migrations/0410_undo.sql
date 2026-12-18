-- Undo 0410. Puts the 0403 two-argument cfs_save_invoice and the 0406 closed-job guard back, drops the container table and the new invoice columns.
drop function if exists public.cfs_save_invoice(jsonb, jsonb, jsonb);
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
create or replace function public.cfs_closed_child_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j uuid; r record := coalesce(new, old);
begin
  if tg_table_name = 'cfs_invoice_lines' then select job_order_id into j from public.cfs_invoices where id = r.invoice_id; else j := r.job_order_id; end if;
  if tg_op = 'UPDATE' and tg_table_name in ('cfs_invoices', 'cfs_bills')
     and (to_jsonb(new) - array['paid_amount', 'paid_on', 'updated_at']) = (to_jsonb(old) - array['paid_amount', 'paid_on', 'updated_at']) then return new; end if;
  if j is not null and exists (select 1 from public.cfs_job_orders o where o.id = j and o.closed) then
    raise exception 'This job order is closed: nothing on it can be changed. An Admin can reopen it with a reason.' using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;
drop table if exists public.cfs_invoice_containers;
drop function if exists public.cfs_invoice_container_guard();
alter table public.cfs_invoice_lines drop column if exists charge_code;
alter table public.cfs_invoices drop column if exists customer_pan, drop column if exists customer_state, drop column if exists cha_name, drop column if exists consignee_name, drop column if exists rcm, drop column if exists payment_mode,
  drop column if exists igm_no, drop column if exists igm_date, drop column if exists item_no, drop column if exists boe_no, drop column if exists boe_date, drop column if exists vessel, drop column if exists line_name, drop column if exists item_desc;
