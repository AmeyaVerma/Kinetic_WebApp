-- A second run stops here and changes nothing; 3900_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3900 and signature = '(done)') then raise exception '3900 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3900 (Siddharth, 26 Dec: "build all this"): gate-out of Fedrex Terminals. Fedrex tables (cfs_*) and Fedrex functions only; RKS and Kinetic are not touched.
--  1. CFS OUT also needs: the job order not on hold, a DO that is still valid on the day out, a NOC that names the box, and every invoice of the job order (or of the box's lot) paid in full.
--     Payment first for everybody; the switch out_credit_customers (off) would let a customer with credit days in the master go on the invoice alone. Each check has one place (_cfs_out_missing); the screen asks the same function (cfs_out_check).
--     An Admin with the override tick can still let a box go with a reason, as before.
--  2. The day out can be typed: never in the future, never before CFS IN. More than out_backdate_days back needs the override. A day out that is already recorded is corrected only by an Admin with a reason.
--  3. Lots: a box goes only on a lot of its own job order, and not once it is out or named on a NOC. A wrong NOC is cancelled with a reason, never deleted.
--  4. Empty return: date, depot and EIR number per box, also after the job order is closed (the empty often goes back later).
insert into public._functions_before (migration, signature, body)
select 3900, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.cfs_out_guard()', 'public.cfs_closed_child_guard()']) x on conflict do nothing;

alter table public.cfs_containers add column if not exists empty_depot text, add column if not exists empty_ref text;
alter table public.cfs_noc add column if not exists cancelled_at timestamptz, add column if not exists cancelled_by_name text, add column if not exists cancel_reason text;

insert into public.cfs_config (tenant_id, key, value, note)
select t.id, v.k, v.v, v.n from public.tenants t cross join (values
  ('out_payment_check', 'on', 'CFS OUT needs every invoice of the job order paid in full (on / off)'),
  ('out_credit_customers', 'off', 'Off (Siddharth, 27 Dec: everything is payment first). On: a customer with credit days in the master may take delivery before paying (on / off)'),
  ('out_backdate_days', '7', 'CFS OUT can be back-dated this many days without the Admin override')) v(k, v, n)
 where public.is_fedrex_tenant(t.id) on conflict (tenant_id, key) do nothing;

-- ---------------------------------------------------------------------------------------------------------------- what a box still needs before CFS OUT
create or replace function public._cfs_out_missing(c public.cfs_containers, p_out date) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare j public.cfs_job_orders; miss text[] := '{}'; v_dest boolean; n int; n_open int; cfg jsonb;
begin
  select * into j from public.cfs_job_orders where id = c.job_order_id;
  select coalesce(jsonb_object_agg(key, value), '{}') into cfg from public.cfs_config where tenant_id = c.tenant_id and key like 'out\_%';
  v_dest := coalesce(c.delivery_type, j.delivery_type) = 'destuff';
  if j.hold then miss := array_append(miss, 'job order is on hold'); end if;
  if c.cfs_in_date is null then miss := array_append(miss, 'CFS IN'); end if;
  if coalesce(c.customs_status, '') <> 'Cleared' then miss := array_append(miss, 'customs cleared'); end if;
  if not j.doc_boe then miss := array_append(miss, 'Bill of Entry'); end if;
  if not j.doc_bl then miss := array_append(miss, 'BL'); end if;
  if not j.doc_duty then miss := array_append(miss, 'duty paid'); end if;
  if not j.doc_ooc then miss := array_append(miss, 'Out of Charge'); end if;
  if not j.doc_do then miss := array_append(miss, 'Delivery Order');
  elsif j.do_validity is null then miss := array_append(miss, 'DO validity date');
  elsif j.do_validity < p_out then miss := array_append(miss, 'valid DO (it ended on ' || to_char(j.do_validity, 'DD/MM/YYYY') || ')'); end if;
  -- the NOC must name the box; a NOC without box rows counts for its lot. Cargo destuffed in the CFS leaves in lots: its box is covered once every lot has its NOC
  if not exists (select 1 from public.cfs_noc x where x.job_order_id = j.id and x.cancelled_at is null
        and (exists (select 1 from public.cfs_noc_rows r where r.noc_id = x.id and r.container_id = c.id)
             or (not exists (select 1 from public.cfs_noc_rows r where r.noc_id = x.id and r.container_id is not null) and (x.lot_id is null or x.lot_id = c.lot_id))))
     and not (v_dest and c.lot_id is null and exists (select 1 from public.cfs_lots l where l.job_order_id = j.id)
              and not exists (select 1 from public.cfs_lots l where l.job_order_id = j.id and not exists (select 1 from public.cfs_noc x where x.lot_id = l.id and x.cancelled_at is null)))
  then miss := array_append(miss, 'NOC'); end if;
  if coalesce(cfg->>'out_payment_check', 'on') <> 'off' then
    select count(*), count(*) filter (where i.total - i.paid_amount
             - coalesce((select sum(case when k.kind = 'credit' then k.total else -k.total end) from public.cfs_notes k where k.invoice_id = i.id and k.status = 'approved'), 0) >= 1
             and not (coalesce(cfg->>'out_credit_customers', 'off') = 'on' and coalesce(cu.payment_terms, 0) > 0))
      into n, n_open
      from public.cfs_invoices i left join public.cfs_customers cu on cu.id = i.customer_id
     where i.job_order_id = j.id and i.status <> 'cancelled' and i.deleted_at is null and (i.lot_id is null or c.lot_id is null or i.lot_id = c.lot_id);
    if n = 0 then miss := array_append(miss, 'an invoice');
    elsif n_open > 0 then miss := array_append(miss, 'payment (' || n_open || case when n_open = 1 then ' invoice' else ' invoices' end || ' not paid in full)'); end if;
  end if;
  if p_out < (now() at time zone 'Asia/Kolkata')::date - coalesce(nullif(regexp_replace(coalesce(cfg->>'out_backdate_days', ''), '\D', '', 'g'), '')::int, 7) then
    miss := array_append(miss, 'an Admin for a day this far back'); end if;
  return miss;
end $$;
revoke all on function public._cfs_out_missing(public.cfs_containers, date) from public, anon, authenticated;

-- The CFS OUT screen asks here. It says how many invoices are open, never an amount, so the yard can see it without the money tick.
create or replace function public.cfs_out_check(p_jo uuid, p_out date default null) returns table(container_id uuid, missing text[])
language plpgsql stable security definer set search_path to 'public' as $$
declare t uuid := public.auth_tenant_id();
begin
  if not (public.cfs_ok(t, 'cfs.out.view') or public.cfs_ok(t, 'cfs.jo.view')) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query select c.id, public._cfs_out_missing(c, coalesce(p_out, (now() at time zone 'Asia/Kolkata')::date))
    from public.cfs_containers c where c.job_order_id = p_jo and c.tenant_id = t and c.cfs_out_date is null;
end $$;
revoke all on function public.cfs_out_check(uuid, date) from public, anon; grant execute on function public.cfs_out_check(uuid, date) to authenticated;

create or replace function public.cfs_out_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare miss text[]; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_name text;
begin
  if tg_op = 'INSERT' then
    if new.cfs_out_date is not null then raise exception 'A new box has no day out yet. Record CFS OUT after it is in.' using errcode = 'check_violation'; end if;
    return new;
  end if;
  if new.cfs_out_date is not distinct from old.cfs_out_date then return new; end if;
  select name into v_name from public.profiles where id = auth.uid();
  if new.cfs_out_date > v_today then raise exception 'The CFS OUT date cannot be in the future.' using errcode = 'check_violation'; end if;
  if new.cfs_out_date < new.cfs_in_date then raise exception 'The CFS OUT date cannot be before CFS IN (%).', to_char(new.cfs_in_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
  if old.cfs_out_date is not null then
    if not (public.can('cfs.out.override.use') and coalesce(btrim(new.out_override_reason), '') <> '' and new.out_override_reason is distinct from old.out_override_reason) then
      raise exception 'CFS OUT of this box is recorded already. Only an Admin with the override tick can correct it, with a reason.' using errcode = 'check_violation'; end if;
    insert into public.cfs_jo_events (tenant_id, job_order_id, container_id, kind, detail, from_value, to_value, reason, by_name)
    values (new.tenant_id, new.job_order_id, new.id, 'cfs_out', new.container_no || ': CFS OUT ' || case when new.cfs_out_date is null then 'taken back' else 'date corrected' end, old.cfs_out_date::text, new.cfs_out_date::text, new.out_override_reason, v_name);
    return new;
  end if;
  miss := public._cfs_out_missing(new, new.cfs_out_date);
  if array_length(miss, 1) > 0 then
    if public.can('cfs.out.override.use') and coalesce(btrim(new.out_override_reason), '') <> '' then
      insert into public.cfs_jo_events (tenant_id, job_order_id, container_id, kind, detail, reason, by_name)
      values (new.tenant_id, new.job_order_id, new.id, 'override', new.container_no || ': CFS OUT override. Missing: ' || array_to_string(miss, ', '), new.out_override_reason, v_name);
    else
      raise exception 'CFS OUT is blocked. Still missing: %.', array_to_string(miss, ', ') using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists cfs_out_guard on public.cfs_containers;
create trigger cfs_out_guard before insert or update of cfs_out_date on public.cfs_containers for each row execute function public.cfs_out_guard();

-- ---------------------------------------------------------------------------------------------------------------- days, lots and empties of a box
create or replace function public.cfs_box_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.port_in_date is distinct from old.port_in_date and new.port_in_date > v_today then raise exception 'The port-in date cannot be in the future.' using errcode = 'check_violation'; end if;
  if new.cfs_in_date is distinct from old.cfs_in_date then
    if new.cfs_in_date > v_today then raise exception 'The CFS IN date cannot be in the future.' using errcode = 'check_violation'; end if;
    if new.cfs_in_date < new.port_in_date then raise exception 'CFS IN cannot be before port in (%).', to_char(new.port_in_date, 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
  end if;
  if new.lot_id is distinct from old.lot_id then
    if old.cfs_out_date is not null then raise exception 'Container % is out already: its lot stays as it is.', new.container_no using errcode = 'check_violation'; end if;
    if new.lot_id is not null and not exists (select 1 from public.cfs_lots l where l.id = new.lot_id and l.job_order_id = new.job_order_id) then raise exception 'That lot is of another job order.' using errcode = 'check_violation'; end if;
    if exists (select 1 from public.cfs_noc_rows r join public.cfs_noc n on n.id = r.noc_id where r.container_id = new.id and n.cancelled_at is null) then
      raise exception 'Container % is named on a NOC. Cancel that NOC first.', new.container_no using errcode = 'check_violation'; end if;
  end if;
  if new.empty_date is distinct from old.empty_date and new.empty_date is not null then
    if new.empty_date > v_today then raise exception 'The empty return date cannot be in the future.' using errcode = 'check_violation'; end if;
    if new.cfs_in_date is null then raise exception 'Container % is not in the CFS yet.', new.container_no using errcode = 'check_violation'; end if;
    if new.empty_date < coalesce(new.cfs_out_date, new.cfs_in_date) then raise exception 'The empty cannot be back at the depot before % (%).', case when new.cfs_out_date is null then 'CFS IN' else 'CFS OUT' end, to_char(coalesce(new.cfs_out_date, new.cfs_in_date), 'DD/MM/YYYY') using errcode = 'check_violation'; end if;
  end if;
  return new;
end $$;
drop trigger if exists cfs_box_guard on public.cfs_containers;
create trigger cfs_box_guard before update on public.cfs_containers for each row execute function public.cfs_box_guard();

-- a NOC: cancelled with a reason, not once a box on it has left; a cancelled one stays cancelled
create or replace function public.cfs_noc_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if old.cancelled_at is not null then raise exception 'This NOC is cancelled. Make a new one.' using errcode = 'check_violation'; end if;
  if new.cancelled_at is not null then
    if coalesce(btrim(new.cancel_reason), '') = '' then raise exception 'A reason is needed to cancel a NOC.' using errcode = 'check_violation'; end if;
    if exists (select 1 from public.cfs_noc_rows r join public.cfs_containers c on c.id = r.container_id where r.noc_id = new.id and c.cfs_out_date is not null) then
      raise exception 'A box on this NOC has left already, so it cannot be cancelled.' using errcode = 'check_violation'; end if;
    new.cancelled_at := now(); new.cancelled_by_name := (select name from public.profiles where id = auth.uid());
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name) values (new.tenant_id, new.job_order_id, 'noc', 'NOC ' || coalesce(new.noc_no, '') || ' cancelled', new.cancel_reason, new.cancelled_by_name);
  end if;
  return new;
end $$;
drop trigger if exists cfs_noc_guard on public.cfs_noc;
create trigger cfs_noc_guard before update on public.cfs_noc for each row execute function public.cfs_noc_guard();

-- a closed job order stays frozen, but the empty of its box can still be written down
create or replace function public.cfs_closed_child_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j uuid; r record := coalesce(new, old);
begin
  if tg_table_name in ('cfs_invoice_lines', 'cfs_invoice_containers') then select job_order_id into j from public.cfs_invoices where id = r.invoice_id;
  elsif tg_table_name = 'cfs_bill_lines' then select job_order_id into j from public.cfs_bills where id = r.bill_id;
  else j := r.job_order_id; end if;
  if tg_op = 'UPDATE' and tg_table_name in ('cfs_invoices', 'cfs_bills')
     and (to_jsonb(new) - array['paid_amount', 'paid_on', 'updated_at']) = (to_jsonb(old) - array['paid_amount', 'paid_on', 'updated_at']) then return new; end if;
  if tg_op = 'UPDATE' and tg_table_name = 'cfs_containers'
     and (to_jsonb(new) - array['empty_date', 'empty_depot', 'empty_ref', 'updated_at']) = (to_jsonb(old) - array['empty_date', 'empty_depot', 'empty_ref', 'updated_at']) then return new; end if;
  if j is not null and exists (select 1 from public.cfs_job_orders o where o.id = j and o.closed) then
    raise exception 'This job order is closed: nothing on it can be changed. An Admin can reopen it with a reason.' using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;

do $r$ declare f text; begin
  foreach f in array array['cfs_out_guard()', 'cfs_box_guard()', 'cfs_noc_guard()', 'cfs_closed_child_guard()'] loop execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop;
end $r$;

insert into public._functions_before (migration, signature, body) values (3900, '(done)', 'select 1');
notify pgrst, 'reload schema';
