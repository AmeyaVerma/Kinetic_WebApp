-- 2473 (Siddharth, 21 Dec 2026, his words): "if there are same things on two different parts of the ERP, they should be in sync for sure."
--
-- Fedrex job orders (cfs_job_orders) keep vessel, voyage, line, customer, shipper, consignee and CHA both as a link to Fedrex's own lists
-- (cfs_vessels, cfs_voyages, cfs_lines, cfs_customers, cfs_parties) and as text, and the ETA next to the voyage's ETA. Nothing kept the
-- two in step: a renamed vessel or a voyage's new ETA stayed old on the job order.
-- After:
--   1) cfs_jo_master_fill (BEFORE INSERT OR UPDATE): when a link is set or changed, the text (and the ETA from the voyage) is taken from
--      the list; a voyage picked also sets its vessel.
--   2) cfs_master_to_jobs (AFTER UPDATE on the six lists): a rename, or a voyage's new ETA, reaches every open job order that links to it.
--      Closed job orders keep what they had. After CFS IN, cfs_jo_before asks a reason for a customer or consignee change, so the rename
--      gives one ("Renamed in the master"); a job order that still refuses is skipped and the master change goes through.
-- Fedrex only. Its lists stay separate from RKS and Kinetic (another business). No data is changed by this file. Undo: 2473_undo.sql.
begin;

create or replace function public.cfs_jo_master_fill()
returns trigger language plpgsql security definer set search_path to 'public' as $$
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
end $$;

drop trigger if exists cfs_jo_master_fill on public.cfs_job_orders;
create trigger cfs_jo_master_fill before insert or update on public.cfs_job_orders
  for each row execute function public.cfs_jo_master_fill();

create or replace function public.cfs_master_to_jobs()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare r record; v_col text; v_val text;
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
end $$;

drop trigger if exists zz_cfs_master_to_jobs on public.cfs_voyages;
create trigger zz_cfs_master_to_jobs after update on public.cfs_voyages for each row execute function public.cfs_master_to_jobs();
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_vessels;
create trigger zz_cfs_master_to_jobs after update of name on public.cfs_vessels for each row execute function public.cfs_master_to_jobs();
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_lines;
create trigger zz_cfs_master_to_jobs after update of name on public.cfs_lines for each row execute function public.cfs_master_to_jobs();
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_parties;
create trigger zz_cfs_master_to_jobs after update of name on public.cfs_parties for each row execute function public.cfs_master_to_jobs();
drop trigger if exists zz_cfs_master_to_jobs on public.cfs_customers;
create trigger zz_cfs_master_to_jobs after update of name, legal_name on public.cfs_customers for each row execute function public.cfs_master_to_jobs();

commit;
