-- 1613 (RKS MNR repairs, Ameya 19 Dec): "a Repairs section to each MNR booking (invoice, damage cost and photos per container), plus the
-- Repair status report and the repairs per line and per customer report".
-- What changes:
--   1. New table ff_container_repairs: at most one repair record per container (RKS). It holds the repair status, who pays
--      (customer or our company, blank = not decided), the damage cost and its currency, the line's or depot's repair invoice
--      (number, date, file), repair photos (up to 12), the repaired date and a note. Company-scoped. Staff of the company read it
--      (never customers or agents). Nobody writes it directly. Files sit in the existing private bucket container-files (SQL 1220),
--      under <company>/<booking>/<container>/, so the bucket's own rules (staff of that company only) cover them.
--   2. set_ff_container_repair(p_ff, p_container, p_patch): the only way in. Company staff only (same rule as set_ff_container_mnr),
--      RKS only, the booking must be open (a closed booking cannot be changed, same as every other container save).
--      Makes the record on the first save, then changes only the fields sent.
--   3. rks_mnr_repairs(p_ff): the Repairs section and the three reports read this. Every repair record of the company (open or
--      closed bookings), plus each container on an open booking that came back with damage = yes and has no repair record yet
--      (status blank). p_ff narrows it to one booking. Staff only, RKS only. The damage cost is the only amount: no sell rate,
--      no profit.
-- No existing row is changed or removed. Undo: 1613_undo.sql (drops the table, so it removes any repair records typed in since).
-- Check: 1613_proof.sql.
begin;

create table if not exists public.ff_container_repairs (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id),
  ff_shipment_id  uuid not null references public.ff_shipments(id) on delete cascade,
  container_id    uuid not null unique references public.ff_containers(id) on delete cascade,
  status          text not null default 'reported'
                  check (status in ('reported', 'estimate', 'approved', 'repaired', 'invoiced', 'settled', 'no_charge')),
  charge_to       text check (charge_to in ('customer', 'company')),
  damage_cost     numeric(14, 2) check (damage_cost >= 0),
  currency        text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  invoice_no      text check (length(invoice_no) <= 60),
  invoice_date    date,
  invoice_file    jsonb,
  photos          jsonb not null default '[]'::jsonb check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 12),
  repaired_on     date,
  note            text check (length(note) <= 1000),
  created_at      timestamptz not null default now(),
  created_by      uuid default auth.uid(),
  updated_at      timestamptz not null default now(),
  updated_by      uuid default auth.uid()
);
comment on table public.ff_container_repairs is '1613: RKS MNR repair record, one per container: status, who pays, damage cost, repair invoice, photos. Written only by set_ff_container_repair().';
create index if not exists ff_container_repairs_tenant_idx on public.ff_container_repairs (tenant_id, status);
create index if not exists ff_container_repairs_shipment_idx on public.ff_container_repairs (ff_shipment_id);

alter table public.ff_container_repairs enable row level security;
drop policy if exists "read ff_container_repairs" on public.ff_container_repairs;
create policy "read ff_container_repairs" on public.ff_container_repairs for select to authenticated using (
  tenant_id = (select public.auth_tenant_id())
  and (select public.auth_role()) is not null and (select public.auth_role()) not in ('customer', 'agent')
  and (select public.can_read_ff())
);
revoke all on public.ff_container_repairs from anon;
revoke all on public.ff_container_repairs from authenticated;
grant select on public.ff_container_repairs to authenticated;

drop trigger if exists ff_container_repairs_audit on public.ff_container_repairs;
create trigger ff_container_repairs_audit after insert or update or delete on public.ff_container_repairs
  for each row execute function public.audit_row_change();

create or replace function public.set_ff_container_repair(p_ff uuid, p_container uuid, p_patch jsonb)
returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; c public.ff_containers%rowtype; k text; v_prefix text; f jsonb; v_photos jsonb := '[]'::jsonb;
  v_ten uuid := public.auth_tenant_id(); v_cost numeric; v_cur text;
begin
  if auth.uid() is null or public.auth_role() is null or public.auth_role() in ('customer', 'agent') then
    raise exception 'Only company staff can change repairs.' using errcode = 'insufficient_privilege';
  end if;
  if v_ten is null or not public.is_rks_tenant(v_ten) then
    raise exception 'Repairs are not turned on for this company.' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(coalesce(p_patch, 'null'::jsonb)) <> 'object' then raise exception 'Nothing to save.' using errcode = 'invalid_parameter_value'; end if;
  for k in select jsonb_object_keys(p_patch) loop
    if k not in ('status', 'charge_to', 'damage_cost', 'currency', 'invoice_no', 'invoice_date', 'invoice_file', 'photos', 'repaired_on', 'note') then
      raise exception 'Unknown repair field.' using errcode = 'restrict_violation';
    end if;
  end loop;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = v_ten and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(s.lc_closed, false) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
  select * into c from public.ff_containers where id = p_container and ff_shipment_id = p_ff and tenant_id = v_ten;
  if not found then raise exception 'That container does not exist. Reload the booking.' using errcode = 'no_data_found'; end if;

  if p_patch ? 'status' and (p_patch ->> 'status') not in ('reported', 'estimate', 'approved', 'repaired', 'invoiced', 'settled', 'no_charge') then
    raise exception 'Unknown repair status.' using errcode = 'invalid_parameter_value';
  end if;
  if p_patch ? 'charge_to' and nullif(p_patch ->> 'charge_to', '') is not null and (p_patch ->> 'charge_to') not in ('customer', 'company') then
    raise exception 'Who pays must be the customer or our company.' using errcode = 'invalid_parameter_value';
  end if;
  if p_patch ? 'damage_cost' and nullif(btrim(p_patch ->> 'damage_cost'), '') is not null then
    begin v_cost := (p_patch ->> 'damage_cost')::numeric; exception when others then
      raise exception 'The damage cost must be a number.' using errcode = 'invalid_parameter_value'; end;
    if v_cost < 0 or v_cost >= 1e12 then raise exception 'The damage cost must be 0 or more.' using errcode = 'invalid_parameter_value'; end if;
  end if;
  if p_patch ? 'currency' then
    v_cur := upper(btrim(coalesce(p_patch ->> 'currency', '')));
    if v_cur !~ '^[A-Z]{3}$' then raise exception 'The currency must be a 3-letter code such as INR or USD.' using errcode = 'invalid_parameter_value'; end if;
  end if;
  v_prefix := v_ten::text || '/' || p_ff::text || '/' || p_container::text || '/';
  if p_patch ? 'invoice_file' and jsonb_typeof(p_patch -> 'invoice_file') = 'object' and left(p_patch -> 'invoice_file' ->> 'path', length(v_prefix)) <> v_prefix then
    raise exception 'That file is not in this container''s folder.' using errcode = 'invalid_parameter_value';
  end if;
  if p_patch ? 'photos' then
    if jsonb_typeof(p_patch -> 'photos') <> 'array' or jsonb_array_length(p_patch -> 'photos') > 12 then raise exception 'Up to 12 repair photos per container.' using errcode = 'invalid_parameter_value'; end if;
    for f in select * from jsonb_array_elements(p_patch -> 'photos') loop
      if left(f ->> 'path', length(v_prefix)) <> v_prefix then raise exception 'That photo is not in this container''s folder.' using errcode = 'invalid_parameter_value'; end if;
      v_photos := v_photos || jsonb_build_array(jsonb_build_object('path', f ->> 'path', 'name', f ->> 'name', 'type', f ->> 'type', 'size', f -> 'size'));
    end loop;
  end if;

  insert into public.ff_container_repairs (tenant_id, ff_shipment_id, container_id)
  values (v_ten, p_ff, p_container)
  on conflict (container_id) do nothing;

  update public.ff_container_repairs set
    status       = case when p_patch ? 'status'       then p_patch ->> 'status' else status end,
    charge_to    = case when p_patch ? 'charge_to'    then nullif(p_patch ->> 'charge_to', '') else charge_to end,
    damage_cost  = case when p_patch ? 'damage_cost'  then v_cost else damage_cost end,
    currency     = case when p_patch ? 'currency'     then v_cur else currency end,
    invoice_no   = case when p_patch ? 'invoice_no'   then nullif(left(btrim(p_patch ->> 'invoice_no'), 60), '') else invoice_no end,
    invoice_date = case when p_patch ? 'invoice_date' then nullif(p_patch ->> 'invoice_date', '')::date else invoice_date end,
    invoice_file = case when p_patch ? 'invoice_file' then case when jsonb_typeof(p_patch -> 'invoice_file') = 'object' then jsonb_build_object('path', p_patch -> 'invoice_file' ->> 'path', 'name', p_patch -> 'invoice_file' ->> 'name', 'type', p_patch -> 'invoice_file' ->> 'type', 'size', p_patch -> 'invoice_file' -> 'size') else null end else invoice_file end,
    photos       = case when p_patch ? 'photos'       then v_photos else photos end,
    repaired_on  = case when p_patch ? 'repaired_on'  then nullif(p_patch ->> 'repaired_on', '')::date else repaired_on end,
    note         = case when p_patch ? 'note'         then nullif(left(btrim(p_patch ->> 'note'), 1000), '') else note end,
    updated_at   = now(),
    updated_by   = auth.uid()
   where container_id = p_container and tenant_id = v_ten;
end $$;
revoke all on function public.set_ff_container_repair(uuid, uuid, jsonb) from public, anon;
grant execute on function public.set_ff_container_repair(uuid, uuid, jsonb) to authenticated;

create or replace function public.rks_mnr_repairs(p_ff uuid default null)
returns table(repair_id uuid, ff_id uuid, ref text, booking_type text, closed boolean, customer text, line_name text, pod text, fpod text,
  container_id uuid, container_no text, size_type text, empty_return_on date, damage boolean, depot_remark text, return_photos integer,
  status text, charge_to text, damage_cost numeric, currency text, invoice_no text, invoice_date date, invoice_file jsonb,
  photos jsonb, repaired_on date, note text, created_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if v_ten is null or auth.uid() is null or public.auth_role() is null or public.auth_role() in ('customer', 'agent')
     or not public.can_read_ff() or not public.is_rks_tenant(v_ten) then return; end if;
  return query
  select r.id, f.id, f.ref, f.booking_type, coalesce(f.lc_closed, false),
         case when f.booking_type = 'Export' then coalesce(f.shipper, f.customer_name) else f.customer_name end,
         f.line_name, f.destination, f.fpod,
         c.id, c.container_no, c.size_type,
         c.empty_dropoff_on,
         c.damage, c.depot_remark, coalesce(jsonb_array_length(case when jsonb_typeof(c.photos) = 'array' then c.photos end), 0),
         r.status, r.charge_to, r.damage_cost, r.currency, r.invoice_no, r.invoice_date, r.invoice_file,
         coalesce(r.photos, '[]'::jsonb), r.repaired_on, r.note, r.created_at, r.updated_at
    from public.ff_containers c
    join public.ff_shipments f on f.id = c.ff_shipment_id
    left join public.ff_container_repairs r on r.container_id = c.id and r.tenant_id = v_ten
   where f.tenant_id = v_ten and c.tenant_id = v_ten and f.deleted_at is null and not coalesce(f.is_test, false)
     and (p_ff is null or f.id = p_ff)
     and (r.id is not null or (c.damage is true and not coalesce(f.lc_closed, false)))
   order by f.ref, c.created_at;
end $$;
revoke all on function public.rks_mnr_repairs(uuid) from public, anon;
grant execute on function public.rks_mnr_repairs(uuid) to authenticated;

commit;
