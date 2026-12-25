-- 2620 undo: puts the triggers and functions back as they were before 2620. Added columns and data stay (they are harmless); voyage rows made by 2620 stay linked.
drop trigger if exists cfs_jo_aa_bl_mirror on public.cfs_job_orders; drop function if exists public.cfs_jo_bl_mirror();
drop trigger if exists zz_cfs_jo_to_voyage on public.cfs_job_orders; drop function if exists public.cfs_jo_to_voyage();
drop trigger if exists cfs_invoices_paid_guard on public.cfs_invoices; drop function if exists public.cfs_invoice_paid_guard();
create or replace function public.cfs_jo_master_fill()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v record;
begin
  if tg_op = 'UPDATE' and coalesce(old.closed, false) and coalesce(new.closed, false) then return new; end if;
  if new.voyage_id is not null and (tg_op = 'INSERT' or new.voyage_id is distinct from old.voyage_id) then
    select vo.voyage, vo.eta, vo.vessel_id into v from public.cfs_voyages vo where vo.id = new.voyage_id;
    if found then
      new.voyage := coalesce(v.voyage, new.voyage);
      new.eta := coalesce(v.eta, new.eta);
      new.vessel_id := coalesce(v.vessel_id, new.vessel_id);
    end if;
  end if;
  if new.vessel_id is not null and (tg_op = 'INSERT' or new.vessel_id is distinct from old.vessel_id) then
    new.vessel := coalesce((select name from public.cfs_vessels where id = new.vessel_id), new.vessel);
  end if;
  if new.line_id is not null and (tg_op = 'INSERT' or new.line_id is distinct from old.line_id) then
    new.line := coalesce((select name from public.cfs_lines where id = new.line_id), new.line);
  end if;
  if new.customer_id is not null and (tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id) then
    new.customer_name := coalesce((select coalesce(nullif(btrim(name), ''), legal_name) from public.cfs_customers where id = new.customer_id), new.customer_name);
  end if;
  if new.shipper_id is not null and (tg_op = 'INSERT' or new.shipper_id is distinct from old.shipper_id) then
    new.shipper := coalesce((select name from public.cfs_parties where id = new.shipper_id), new.shipper);
  end if;
  if new.consignee_id is not null and (tg_op = 'INSERT' or new.consignee_id is distinct from old.consignee_id) then
    new.consignee := coalesce((select name from public.cfs_parties where id = new.consignee_id), new.consignee);
  end if;
  return new;
end $function$;
-- cfs_master_to_jobs as before 2620 (voyage branch pushed voyage, eta and vessel only)
create or replace function public.cfs_master_to_jobs()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare r record; v_val text;
begin
  if tg_table_name = 'cfs_voyages' then
    if (new.voyage, new.eta, new.vessel_id) is not distinct from (old.voyage, old.eta, old.vessel_id) then return null; end if;
    for r in select id from public.cfs_job_orders where voyage_id = new.id and not coalesce(closed, false) loop
      begin
        update public.cfs_job_orders set voyage = new.voyage, eta = coalesce(new.eta, eta), vessel_id = new.vessel_id,
               vessel = coalesce((select name from public.cfs_vessels where id = new.vessel_id), vessel)
         where id = r.id;
      exception when others then null;
      end;
    end loop;
    return null;
  end if;

  if tg_table_name = 'cfs_customers' then
    v_val := coalesce(nullif(btrim(new.name), ''), new.legal_name);
    if v_val is not distinct from coalesce(nullif(btrim(old.name), ''), old.legal_name) then return null; end if;
    for r in select id from public.cfs_job_orders where customer_id = new.id and not coalesce(closed, false) and customer_name is distinct from v_val loop
      begin
        update public.cfs_job_orders set customer_name = v_val, change_reason = 'Renamed in the master' where id = r.id;
      exception when others then null;
      end;
    end loop;
    return null;
  end if;

  if new.name is not distinct from old.name then return null; end if;
  for r in select id, vessel_id, line_id, shipper_id, consignee_id from public.cfs_job_orders
            where not coalesce(closed, false) and new.id in (vessel_id, line_id, shipper_id, consignee_id) loop
    begin
      update public.cfs_job_orders set
        vessel = case when tg_table_name = 'cfs_vessels' and r.vessel_id = new.id then new.name else vessel end,
        line = case when tg_table_name = 'cfs_lines' and r.line_id = new.id then new.name else line end,
        shipper = case when tg_table_name = 'cfs_parties' and r.shipper_id = new.id then new.name else shipper end,
        consignee = case when tg_table_name = 'cfs_parties' and r.consignee_id = new.id then new.name else consignee end,
        change_reason = 'Renamed in the master'
       where id = r.id;
    exception when others then null;
    end;
  end loop;
  return null;
end $function$;
create or replace function public.cfs_issue_invoice(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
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
end $function$;
update public.access_catalogue set page = 'Yard' where company = 'fedrex' and page = 'Ops';
insert into public.cfs_access_presets (preset, key) values ('Documentation', 'cfs.masters.view'), ('Management', 'cfs.masters.view');
