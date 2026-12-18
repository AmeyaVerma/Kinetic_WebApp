-- 0406 Fedrex FJ8: "Job closed" as the last step of a job order, enforced in the database. Additive, cfs_* only.
-- Accounts (tick cfs.jo.close) closes a job once every container is out and an invoice is issued with no draft left. After that nobody edits
-- the job order, its containers, lots, NOC, invoices, invoice lines or bills. Only an Admin reopens it, with a reason that is logged.
-- (Recording a payment on an invoice or bill still works after close: it is not an edit of the job.) Nothing of RKS or Kinetic is touched.

alter table public.cfs_job_orders
  add column if not exists closed boolean not null default false, add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid, add column if not exists closed_by_name text, add column if not exists reopen_reason text;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
values ('cfs.jo.close', 'fedrex', 'Job orders', 'Close a job order (Accounts)', 'use', 'cfs.jo.view', 2015) on conflict (key) do nothing;
insert into public.cfs_access_presets (preset, key) values ('Accounts', 'cfs.jo.close') on conflict do nothing;

create or replace function public.cfs_jo_a_close_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_open int; v_all int;
begin
  if tg_op = 'INSERT' then new.closed := false; new.closed_at := null; new.closed_by := null; new.closed_by_name := null; new.reopen_reason := null; return new; end if;
  select name into v_name from public.profiles where id = auth.uid();
  if old.closed and new.closed then
    raise exception 'This job order is closed. Only an Admin can reopen it, with a reason.' using errcode = 'check_violation';
  end if;
  if not old.closed and new.closed then
    if not public.can('cfs.jo.close') then raise exception 'Only Accounts (the close tick) can close a job order.' using errcode = 'insufficient_privilege'; end if;
    select count(*) filter (where cfs_out_date is null), count(*) into v_open, v_all from public.cfs_containers where job_order_id = old.id;
    if v_all = 0 or v_open > 0 then raise exception 'A job order is closed only after CFS OUT of every container.' using errcode = 'check_violation'; end if;
    if not old.invoiced or exists (select 1 from public.cfs_invoices i where i.job_order_id = old.id and i.status = 'draft') then
      raise exception 'Close the job only after every invoice is issued (none left as a draft, at least one issued).' using errcode = 'check_violation';
    end if;
    new.closed_at := now(); new.closed_by := auth.uid(); new.closed_by_name := v_name; new.reopen_reason := null;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (old.tenant_id, old.id, 'closed', 'Job closed', v_name);
  elsif old.closed and not new.closed then
    if public.auth_role() is distinct from 'admin' then raise exception 'Only an Admin can reopen a closed job order.' using errcode = 'insufficient_privilege'; end if;
    if coalesce(btrim(new.reopen_reason), '') = '' then raise exception 'A reason is needed to reopen a closed job order.' using errcode = 'check_violation'; end if;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name) values (old.tenant_id, old.id, 'reopened', 'Job reopened by Admin', new.reopen_reason, v_name);
    new.closed_at := null; new.closed_by := null; new.closed_by_name := null; new.reopen_reason := null;
  end if;
  return new;
end $$;
drop trigger if exists cfs_jo_a_close_guard on public.cfs_job_orders;
create trigger cfs_jo_a_close_guard before insert or update on public.cfs_job_orders for each row execute function public.cfs_jo_a_close_guard();

-- children of a closed job order are frozen too
create or replace function public.cfs_closed_child_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j uuid; r record := coalesce(new, old);
begin
  if tg_table_name = 'cfs_invoice_lines' then select job_order_id into j from public.cfs_invoices where id = r.invoice_id; else j := r.job_order_id; end if;
  -- a payment recorded on an invoice or bill is not an edit of the job
  if tg_op = 'UPDATE' and tg_table_name in ('cfs_invoices', 'cfs_bills')
     and (to_jsonb(new) - array['paid_amount', 'paid_on', 'updated_at']) = (to_jsonb(old) - array['paid_amount', 'paid_on', 'updated_at']) then return new; end if;
  if j is not null and exists (select 1 from public.cfs_job_orders o where o.id = j and o.closed) then
    raise exception 'This job order is closed: nothing on it can be changed. An Admin can reopen it with a reason.' using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;
do $$
declare t text;
begin
  foreach t in array array['cfs_containers', 'cfs_lots', 'cfs_noc', 'cfs_invoices', 'cfs_invoice_lines', 'cfs_bills'] loop
    execute format('drop trigger if exists cfs_closed_guard on public.%I', t);
    execute format('create trigger cfs_closed_guard before insert or update or delete on public.%I for each row execute function public.cfs_closed_child_guard()', t);
  end loop;
end $$;
