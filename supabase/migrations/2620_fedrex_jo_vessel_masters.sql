-- 2620 Fedrex: job order HBL/MBL, one vessel-voyage synced both ways with the master, masters for Admin + Accounts only,
-- Yard menu renamed Ops, tax invoice only once the proforma is paid in full (RKS rule, Siddharth 21 Dec "Paid first, like RKS").
-- Fedrex tables only (cfs_*). RKS and Kinetic tables are not touched. Old columns (bl_no, bl_date, edi_ref, voyage, cfs_jo_legs) are kept.

-- 1. HBL / MBL and ETB
alter table public.cfs_job_orders add column if not exists hbl_no text, add column if not exists hbl_date date,
  add column if not exists mbl_no text, add column if not exists mbl_date date, add column if not exists etb date;
alter table public.cfs_voyages add column if not exists etb date;

-- existing BL number and date go into MBL (the line's BL on the IGM); bl_no stays as it was
update public.cfs_job_orders set mbl_no = bl_no, mbl_date = coalesce(mbl_date, bl_date)
 where bl_no is not null and mbl_no is null and hbl_no is null and not coalesce(closed, false);

-- bl_no / bl_date keep working everywhere (invoices, DSR, mails, search): they follow HBL when there is one, else MBL
create or replace function public.cfs_jo_bl_mirror() returns trigger language plpgsql set search_path = public as $$
begin
  if nullif(btrim(new.hbl_no), '') is not null then new.bl_no := btrim(new.hbl_no); new.bl_date := new.hbl_date;
  elsif nullif(btrim(new.mbl_no), '') is not null then new.bl_no := btrim(new.mbl_no); new.bl_date := new.mbl_date;
  end if;
  return new;
end $$;
drop trigger if exists cfs_jo_aa_bl_mirror on public.cfs_job_orders;
create trigger cfs_jo_aa_bl_mirror before insert or update on public.cfs_job_orders for each row execute function public.cfs_jo_bl_mirror();

-- 2. Vessel and voyage as one. A job order whose vessel was typed (not picked) gets its vessel in the master;
--    every job order with a vessel and no voyage row gets one (voyage "-" when none was typed). Closed job orders are left as they are.
insert into public.cfs_vessels (tenant_id, name)
select distinct on (j.tenant_id, upper(btrim(j.vessel))) j.tenant_id, upper(btrim(j.vessel)) from public.cfs_job_orders j
 where j.vessel_id is null and nullif(btrim(j.vessel), '') is not null and not coalesce(j.closed, false)
   and not exists (select 1 from public.cfs_vessels v where v.tenant_id = j.tenant_id and upper(btrim(v.name)) = upper(btrim(j.vessel)));
update public.cfs_job_orders j set vessel_id = v.id
  from public.cfs_vessels v where j.vessel_id is null and not coalesce(j.closed, false) and v.tenant_id = j.tenant_id and upper(btrim(v.name)) = upper(btrim(j.vessel));
insert into public.cfs_voyages (tenant_id, vessel_id, voyage, eta, igm_no, igm_date)
select distinct on (j.vessel_id, coalesce(nullif(btrim(j.voyage), ''), '-')) j.tenant_id, j.vessel_id, coalesce(nullif(btrim(j.voyage), ''), '-'), j.eta, j.igm_no, j.igm_date
  from public.cfs_job_orders j where j.vessel_id is not null and j.voyage_id is null and not coalesce(j.closed, false)
 order by j.vessel_id, coalesce(nullif(btrim(j.voyage), ''), '-'), j.created_at
on conflict (vessel_id, voyage) do nothing;
update public.cfs_job_orders j set voyage_id = v.id, voyage = v.voyage
  from public.cfs_voyages v where j.voyage_id is null and not coalesce(j.closed, false) and j.vessel_id = v.vessel_id and v.voyage = coalesce(nullif(btrim(j.voyage), ''), '-');

-- picking a voyage fills ETA, ETB, IGM number and IGM date only where the job order left them empty (what was typed wins)
create or replace function public.cfs_jo_master_fill()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v record;
begin
  if tg_op = 'UPDATE' and coalesce(old.closed, false) and coalesce(new.closed, false) then return new; end if;
  if new.voyage_id is not null and (tg_op = 'INSERT' or new.voyage_id is distinct from old.voyage_id) then
    select vo.voyage, vo.eta, vo.etb, vo.igm_no, vo.igm_date, vo.vessel_id into v from public.cfs_voyages vo where vo.id = new.voyage_id;
    if found then
      new.voyage := coalesce(v.voyage, new.voyage);
      new.eta := coalesce(new.eta, v.eta);
      new.etb := coalesce(new.etb, v.etb);
      new.igm_no := coalesce(nullif(btrim(new.igm_no), ''), v.igm_no);
      new.igm_date := coalesce(new.igm_date, v.igm_date);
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

-- master to job orders: a voyage's ETA, ETB, IGM number and IGM date go to every open job order on it
create or replace function public.cfs_master_to_jobs()
 returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare r record; v_val text;
begin
  if tg_table_name = 'cfs_voyages' then
    if (new.voyage, new.eta, new.etb, new.igm_no, new.igm_date, new.vessel_id) is not distinct from (old.voyage, old.eta, old.etb, old.igm_no, old.igm_date, old.vessel_id) then return null; end if;
    for r in select id from public.cfs_job_orders where voyage_id = new.id and not coalesce(closed, false) loop
      begin
        update public.cfs_job_orders set voyage = new.voyage, eta = coalesce(new.eta, eta), etb = coalesce(new.etb, etb),
               igm_no = coalesce(new.igm_no, igm_no), igm_date = coalesce(new.igm_date, igm_date), vessel_id = new.vessel_id,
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

-- job order to master: dates saved on a job order go to its voyage (and from there to every other open job order on it).
-- Only for a save made by a person (depth 1), so the voyage's own push back to job orders does not loop.
create or replace function public.cfs_jo_to_voyage() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if pg_trigger_depth() > 1 or new.voyage_id is null or coalesce(new.closed, false) then return null; end if;
  if tg_op = 'UPDATE' and (new.eta, new.etb, new.igm_no, new.igm_date, new.voyage_id) is not distinct from (old.eta, old.etb, old.igm_no, old.igm_date, old.voyage_id) then return null; end if;
  update public.cfs_voyages set eta = coalesce(new.eta, eta), etb = coalesce(new.etb, etb), igm_no = coalesce(nullif(btrim(new.igm_no), ''), igm_no), igm_date = coalesce(new.igm_date, igm_date)
   where id = new.voyage_id and tenant_id = new.tenant_id
     and (eta, etb, igm_no, igm_date) is distinct from (coalesce(new.eta, eta), coalesce(new.etb, etb), coalesce(nullif(btrim(new.igm_no), ''), igm_no), coalesce(new.igm_date, igm_date));
  return null;
end $$;
drop trigger if exists zz_cfs_jo_to_voyage on public.cfs_job_orders;
create trigger zz_cfs_jo_to_voyage after insert or update on public.cfs_job_orders for each row execute function public.cfs_jo_to_voyage();

-- 3. Masters: Admin and the Accounts preset only (Siddharth 21 Dec change 7)
delete from public.cfs_access_presets where key like 'cfs.masters.%' and preset <> 'Accounts';
insert into public.cfs_access_presets (preset, key) select 'Accounts', 'cfs.masters.use'
 where not exists (select 1 from public.cfs_access_presets where preset = 'Accounts' and key = 'cfs.masters.use');
-- staff who hold masters ticks without the Accounts money ticks lose them; Accounts holders get "masters: edit"
delete from public.access_grants g where g.key like 'cfs.masters.%'
   and not exists (select 1 from public.access_grants t where t.user_id = g.user_id and t.tenant_id = g.tenant_id and t.key = 'cfs.tariffs.view');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select distinct g.tenant_id, g.user_id, 'cfs.masters.use', '2620: masters for Accounts'
  from public.access_grants g where g.key = 'cfs.tariffs.use'
   and not exists (select 1 from public.access_grants t where t.user_id = g.user_id and t.tenant_id = g.tenant_id and t.key = 'cfs.masters.use');
update public.access_catalogue set label = 'Masters: see and edit customers, vendors, vessels and lists' where key = 'cfs.masters.use' and company = 'fedrex';

-- 4. Yard menu is now Ops
update public.access_catalogue set page = 'Ops' where company = 'fedrex' and page = 'Yard';

-- 5. Tax invoice only once the proforma is paid in full (RKS rule)
create or replace function public.cfs_issue_invoice(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare t uuid := public.auth_tenant_id(); inv public.cfs_invoices;
begin
  if not public.cfs_ok(t, 'cfs.invoices.use') then raise exception 'Not allowed.'; end if;
  select * into inv from public.cfs_invoices where id = p_id and tenant_id = t and status = 'draft' and deleted_at is null;
  if not found then raise exception 'Only a draft can be issued.'; end if;
  if inv.total <> (select coalesce(sum(amount), 0) from public.cfs_invoice_lines where invoice_id = p_id) + inv.cgst + inv.sgst + inv.igst + inv.round_off then raise exception 'The lines no longer add up to the total. Save the draft again.'; end if;
  if coalesce(inv.paid_amount, 0) + 0.5 < inv.total then
    raise exception 'Mark the proforma paid first (UTR and payment advice). A tax invoice is made only once it is paid in full.' using errcode = 'check_violation';
  end if;
  perform set_config('cfs.inv_issue', '1', true);
  update public.cfs_invoices set status = 'issued' where id = p_id;
  perform set_config('cfs.inv_issue', '', true);
  if inv.job_order_id is not null then
    update public.cfs_job_orders set invoiced = true where id = inv.job_order_id;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (t, inv.job_order_id, 'invoiced', 'Invoice ' || inv.invoice_no || ' issued', (select name from public.profiles where id = auth.uid()));
  end if;
end $function$;

-- a paid proforma's amounts are frozen: changing them would leave the payment against a different total
create or replace function public.cfs_invoice_paid_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if old.status = 'draft' and coalesce(old.paid_amount, 0) > 0 and (new.total <> old.total or new.subtotal <> old.subtotal) then
    raise exception 'Money has been received on this proforma, so its amounts cannot change. Void the payment first.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists cfs_invoices_paid_guard on public.cfs_invoices;
create trigger cfs_invoices_paid_guard before update on public.cfs_invoices for each row execute function public.cfs_invoice_paid_guard();
