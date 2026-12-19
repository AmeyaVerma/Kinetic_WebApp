-- 1613 (RKS MNR repairs, Ameya 19 Dec): "add a section for repairs for each booking in mnr, user can put in the invoice, damage costs and photos
-- for the specific container he chooses", a Repair status report (booking no., customer, container no., repair cost) and the number of
-- containers repaired per line and per customer.
--   1. ff_container_repairs: one row per repair on one container of a booking (several repairs per container allowed):
--      status (Repair pending / Repaired), invoice no. and date, invoice files, photos, cost + currency, remark. Files sit in the private bucket
--      container-files (SQL 1220) under <company>/<booking>/<container>/, the same folder rule as the One container panel.
--      No direct table access: reads and writes go through the functions below (RLS on, no policies).
--   2. rks_container_repairs(p_ff): every repair of the company (or one booking), open and closed bookings, with booking no., customer, line,
--      container no. The cost follows the money rule (money_visible: company Admin); other staff get cost null and cost_entered true/false.
--   3. save_ff_container_repair(p_ff, p_container, p_id, p_patch): any staff of the company (like set_ff_container_mnr); a closed booking still
--      takes a repair, because the line's repair bill often comes after the box is back. Once a cost is entered only an Admin can change it.
--   4. delete_ff_container_repair(p_id): Admin, or the person who added it.
-- Undo: 1613_undo.sql (drops the functions and the table, which removes every repair typed in; files in the bucket stay).

create table if not exists public.ff_container_repairs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  container_id uuid not null references public.ff_containers(id) on delete cascade,
  status text not null default 'Repair pending' check (status in ('Repair pending', 'Repaired')),
  invoice_no text,
  invoice_date date,
  invoice_files jsonb not null default '[]'::jsonb,
  photos jsonb not null default '[]'::jsonb,
  repair_cost numeric(14, 2) check (repair_cost is null or repair_cost >= 0),
  currency text not null default 'INR' check (currency in ('INR', 'USD', 'EUR', 'AED')),
  remark text,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
comment on table public.ff_container_repairs is '1613: repairs per container of a booking (MNR). Read and write only through rks_container_repairs / save_ff_container_repair / delete_ff_container_repair.';
create index if not exists ff_container_repairs_tenant_idx on public.ff_container_repairs (tenant_id, ff_shipment_id);
create index if not exists ff_container_repairs_container_idx on public.ff_container_repairs (container_id);
alter table public.ff_container_repairs enable row level security;
revoke all on table public.ff_container_repairs from public, anon, authenticated;

create or replace function public.rks_container_repairs(p_ff uuid default null)
returns table(id uuid, ff_id uuid, ref text, booking_type text, customer text, line_name text, pod text, closed boolean,
  container_id uuid, container_no text, size_type text, status text, invoice_no text, invoice_date date,
  invoice_files jsonb, photos jsonb, repair_cost numeric, currency text, cost_entered boolean, remark text,
  created_at timestamptz, updated_at timestamptz, mine boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_money boolean;
begin
  if v_ten is null or auth.uid() is null or public.auth_role() in ('customer', 'agent') or not public.can_read_ff() or not public.ff_rules_tenant(v_ten) then return; end if;
  v_money := public.money_visible(v_ten);
  return query
  select r.id, f.id, f.ref, f.booking_type, coalesce(f.customer_name, f.shipper), f.line_name, f.destination, coalesce(f.lc_closed, false),
         c.id, c.container_no, c.size_type, r.status, r.invoice_no, r.invoice_date,
         r.invoice_files, r.photos, case when v_money then r.repair_cost end, r.currency, r.repair_cost is not null, r.remark,
         r.created_at, r.updated_at, r.created_by = auth.uid()
    from public.ff_container_repairs r
    join public.ff_shipments f on f.id = r.ff_shipment_id
    join public.ff_containers c on c.id = r.container_id
   where r.tenant_id = v_ten and f.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false)
     and (p_ff is null or r.ff_shipment_id = p_ff)
   order by f.ref, c.container_no nulls last, r.created_at;
end $$;
revoke all on function public.rks_container_repairs(uuid) from public, anon;
grant execute on function public.rks_container_repairs(uuid) to authenticated;

create or replace function public.save_ff_container_repair(p_ff uuid, p_container uuid, p_id uuid, p_patch jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; r public.ff_container_repairs%rowtype; k text; f jsonb;
  v_prefix text; v_photos jsonb := '[]'::jsonb; v_files jsonb := '[]'::jsonb; v_cost numeric; v_id uuid;
begin
  if auth.uid() is null or v_ten is null or public.auth_role() is null or public.auth_role() in ('customer', 'agent') then
    raise exception 'Only company staff can add repairs.' using errcode = 'insufficient_privilege';
  end if;
  if not public.ff_rules_tenant(v_ten) then raise exception 'Repairs are not on for this company.' using errcode = 'insufficient_privilege'; end if;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then raise exception 'Nothing to save.' using errcode = 'invalid_parameter_value'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('status', 'invoice_no', 'invoice_date', 'invoice_files', 'photos', 'repair_cost', 'currency', 'remark') then
      raise exception 'Unknown repair field.' using errcode = 'restrict_violation';
    end if;
  end loop;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = v_ten and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not exists (select 1 from public.ff_containers where id = p_container and ff_shipment_id = p_ff and tenant_id = v_ten) then
    raise exception 'That container is not on this booking. Reload the booking.' using errcode = 'no_data_found';
  end if;
  if p_id is not null then
    select * into r from public.ff_container_repairs where id = p_id and tenant_id = v_ten and ff_shipment_id = p_ff and container_id = p_container;
    if not found then raise exception 'That repair does not exist. Reload the booking.' using errcode = 'no_data_found'; end if;
  end if;
  v_prefix := v_ten::text || '/' || p_ff::text || '/' || p_container::text || '/';
  if p_patch ? 'photos' then
    if jsonb_typeof(p_patch -> 'photos') <> 'array' or jsonb_array_length(p_patch -> 'photos') > 12 then raise exception 'Up to 12 photos per repair.' using errcode = 'invalid_parameter_value'; end if;
    for f in select * from jsonb_array_elements(p_patch -> 'photos') loop
      if left(f ->> 'path', length(v_prefix)) <> v_prefix then raise exception 'That photo is not in this container''s folder.' using errcode = 'invalid_parameter_value'; end if;
      v_photos := v_photos || jsonb_build_array(jsonb_build_object('path', f ->> 'path', 'name', f ->> 'name', 'type', f ->> 'type', 'size', f -> 'size'));
    end loop;
  end if;
  if p_patch ? 'invoice_files' then
    if jsonb_typeof(p_patch -> 'invoice_files') <> 'array' or jsonb_array_length(p_patch -> 'invoice_files') > 5 then raise exception 'Up to 5 invoice files per repair.' using errcode = 'invalid_parameter_value'; end if;
    for f in select * from jsonb_array_elements(p_patch -> 'invoice_files') loop
      if left(f ->> 'path', length(v_prefix)) <> v_prefix then raise exception 'That invoice file is not in this container''s folder.' using errcode = 'invalid_parameter_value'; end if;
      v_files := v_files || jsonb_build_array(jsonb_build_object('path', f ->> 'path', 'name', f ->> 'name', 'type', f ->> 'type', 'size', f -> 'size'));
    end loop;
  end if;
  if p_patch ? 'repair_cost' then
    v_cost := nullif(btrim(p_patch ->> 'repair_cost'), '')::numeric;
    if v_cost is not null and v_cost < 0 then raise exception 'The repair cost cannot be below zero.' using errcode = 'invalid_parameter_value'; end if;
    if p_id is not null and r.repair_cost is not null and v_cost is distinct from r.repair_cost and not public.money_visible(v_ten) then
      raise exception 'Only an Admin can change a repair cost once it is entered.' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if p_patch ? 'status' and coalesce(p_patch ->> 'status', '') not in ('Repair pending', 'Repaired') then raise exception 'Unknown repair status.' using errcode = 'invalid_parameter_value'; end if;
  if p_patch ? 'currency' and coalesce(p_patch ->> 'currency', '') not in ('INR', 'USD', 'EUR', 'AED') then raise exception 'Unknown currency.' using errcode = 'invalid_parameter_value'; end if;

  if p_id is null then
    insert into public.ff_container_repairs (tenant_id, ff_shipment_id, container_id, status, invoice_no, invoice_date, invoice_files, photos, repair_cost, currency, remark)
    values (v_ten, p_ff, p_container, coalesce(p_patch ->> 'status', 'Repair pending'), nullif(btrim(p_patch ->> 'invoice_no'), ''),
            nullif(p_patch ->> 'invoice_date', '')::date, v_files, v_photos, v_cost, coalesce(p_patch ->> 'currency', 'INR'), nullif(btrim(p_patch ->> 'remark'), ''))
    returning ff_container_repairs.id into v_id;
  else
    update public.ff_container_repairs x set
      status        = case when p_patch ? 'status' then p_patch ->> 'status' else x.status end,
      invoice_no    = case when p_patch ? 'invoice_no' then nullif(btrim(p_patch ->> 'invoice_no'), '') else x.invoice_no end,
      invoice_date  = case when p_patch ? 'invoice_date' then nullif(p_patch ->> 'invoice_date', '')::date else x.invoice_date end,
      invoice_files = case when p_patch ? 'invoice_files' then v_files else x.invoice_files end,
      photos        = case when p_patch ? 'photos' then v_photos else x.photos end,
      repair_cost   = case when p_patch ? 'repair_cost' then v_cost else x.repair_cost end,
      currency      = case when p_patch ? 'currency' then p_patch ->> 'currency' else x.currency end,
      remark        = case when p_patch ? 'remark' then nullif(btrim(p_patch ->> 'remark'), '') else x.remark end,
      updated_at = now(), updated_by = auth.uid()
     where x.id = p_id
    returning x.id into v_id;
  end if;
  return v_id;
end $$;
revoke all on function public.save_ff_container_repair(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_ff_container_repair(uuid, uuid, uuid, jsonb) to authenticated;

create or replace function public.delete_ff_container_repair(p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); r public.ff_container_repairs%rowtype;
begin
  if auth.uid() is null or v_ten is null or public.auth_role() in ('customer', 'agent') then
    raise exception 'Only company staff can remove repairs.' using errcode = 'insufficient_privilege';
  end if;
  select * into r from public.ff_container_repairs where id = p_id and tenant_id = v_ten;
  if not found then raise exception 'That repair does not exist. Reload the booking.' using errcode = 'no_data_found'; end if;
  if not (public.money_visible(v_ten) or r.created_by = auth.uid()) then
    raise exception 'Only an Admin or the person who added it can remove a repair.' using errcode = 'insufficient_privilege';
  end if;
  delete from public.ff_container_repairs where id = p_id;
end $$;
revoke all on function public.delete_ff_container_repair(uuid) from public, anon;
grant execute on function public.delete_ff_container_repair(uuid) to authenticated;
