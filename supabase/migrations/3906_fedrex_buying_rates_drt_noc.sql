-- A second run stops here and changes nothing; 3906_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3906 and signature = '(done)') then raise exception '3906 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3906 (Sandesh, 27 Dec 2026):
--  1. what a CFS (MSWC, DRT) charges Fedrex, kept with versions like the customers' tariffs, so a purchase invoice can be checked against it. Ground rent goes by day slabs after the free days.
--     The rates themselves are not in this file: the repository is public.
--  2. the NOC to DRT (CONCOR) names the day it is valid to, which is also the day the gate pass is allowed till.

create table public.cfs_buy_tariffs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), partner_code text not null, vendor_id uuid references public.cfs_vendors(id),
  version int not null check (version > 0), start_date date not null, status text not null default 'active' check (status in ('active', 'old')),
  free_days int not null default 0 check (free_days between 0 and 365), free_days_special int not null default 0 check (free_days_special between 0 and 365),
  special_multiplier numeric not null default 1 check (special_multiplier between 1 and 10),
  -- after_free: the first day after the free days is day 1 of the slabs. day_one: the slabs count from the day of CFS IN, and the free days are only not charged.
  slab_from text not null default 'after_free' check (slab_from in ('after_free', 'day_one')),
  notes text, created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(),
  unique (tenant_id, partner_code, version)
);
create unique index cfs_buy_tariffs_one_active on public.cfs_buy_tariffs (tenant_id, partner_code) where status = 'active';
create table public.cfs_buy_rates (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), tariff_id uuid not null references public.cfs_buy_tariffs(id),
  kind text not null check (kind in ('charge', 'ground', 'empty')), charge_code text, label text not null check (btrim(label) <> ''), unit text not null default 'container' check (unit in ('container', 'ton', 'day')),
  day_from int, day_to int, rate20 numeric check (rate20 >= 0), rate40 numeric check (rate40 >= 0), sort int not null default 0,
  check (kind = 'charge' and charge_code is not null or kind <> 'charge' and day_from >= 1 and (day_to is null or day_to >= day_from))
);
create index cfs_buy_rates_tariff on public.cfs_buy_rates (tariff_id, sort);
select public.cfs_wire_any('cfs_buy_tariffs', 'cfs.tariffs.use', array['cfs.tariffs.view', 'cfs.bills.view']);
select public.cfs_wire_any('cfs_buy_rates', 'cfs.tariffs.use', array['cfs.tariffs.view', 'cfs.bills.view']);
-- written only by the function below, whole or not at all; a version already used is never changed
revoke insert, update, delete on public.cfs_buy_tariffs, public.cfs_buy_rates from authenticated;

create function public.cfs_save_buy_tariff(p_head jsonb, p_rates jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); v_pc text := p_head->>'partner_code'; v_start date := (p_head->>'start_date')::date; o public.cfs_buy_tariffs; v_id uuid; v_vendor uuid := nullif(p_head->>'vendor_id', '')::uuid; k text; r record; last int;
begin
  if not coalesce(public.cfs_ok(t, 'cfs.tariffs.use'), false) then raise exception 'Not allowed.'; end if;
  if not exists (select 1 from public.cfs_partners where tenant_id = t and code = v_pc) then raise exception 'Pick the CFS.'; end if;
  if v_start is null then raise exception 'Set the day these rates start.'; end if;
  if v_vendor is null or not exists (select 1 from public.cfs_vendors where id = v_vendor and tenant_id = t) then raise exception 'Pick the vendor who sends the bills of this CFS.'; end if;
  if jsonb_array_length(coalesce(p_rates, '[]')) = 0 then raise exception 'There are no rates.'; end if;
  perform pg_advisory_xact_lock(hashtext('cfs_buy_tariff' || t || v_pc));
  select * into o from public.cfs_buy_tariffs where tenant_id = t and partner_code = v_pc order by version desc limit 1;
  if o.id is not null and o.version is distinct from (p_head->>'from_version')::int then raise exception 'These rates were changed by someone else in the meantime. Open them again.'; end if;
  if v_start <= o.start_date then raise exception 'The new version must start after the current one (%).', to_char(o.start_date, 'DD/MM/YYYY'); end if;
  update public.cfs_buy_tariffs set status = 'old' where tenant_id = t and partner_code = v_pc and status = 'active';
  insert into public.cfs_buy_tariffs (tenant_id, partner_code, vendor_id, version, start_date, free_days, free_days_special, special_multiplier, slab_from, notes, created_by_name)
  values (t, v_pc, v_vendor, coalesce(o.version, 0) + 1, v_start, coalesce((p_head->>'free_days')::int, 0), coalesce((p_head->>'free_days_special')::int, 0), coalesce((p_head->>'special_multiplier')::numeric, 1),
    coalesce(p_head->>'slab_from', 'after_free'), nullif(btrim(p_head->>'notes'), ''), (select name from public.profiles where id = auth.uid())) returning id into v_id;
  insert into public.cfs_buy_rates (tenant_id, tariff_id, kind, charge_code, label, unit, day_from, day_to, rate20, rate40, sort)
  select t, v_id, x->>'kind', nullif(x->>'charge_code', ''), btrim(x->>'label'), coalesce(x->>'unit', 'container'), (x->>'day_from')::int, (x->>'day_to')::int, (x->>'rate20')::numeric, (x->>'rate40')::numeric, n::int
    from jsonb_array_elements(p_rates) with ordinality e(x, n);
  -- the slabs of a kind follow each other from day 1 without a gap and the last one is open
  foreach k in array array['ground', 'empty'] loop
    last := 0;
    for r in select day_from, day_to from public.cfs_buy_rates where tariff_id = v_id and kind = k order by day_from loop
      if last is null or r.day_from <> last + 1 then raise exception 'The day slabs must follow each other from day 1, and only the last one stays open.'; end if;
      last := r.day_to;
    end loop;
    if last > 0 then raise exception 'The last day slab must stay open (no end day).'; end if;
  end loop;
  return v_id;
end $f$;
revoke all on function public.cfs_save_buy_tariff(jsonb, jsonb) from public, anon;
grant execute on function public.cfs_save_buy_tariff(jsonb, jsonb) to authenticated;

-- charges a CFS bills that the charge master did not have; they are for purchase bills only
insert into public.cfs_charges (tenant_id, code, name, group_name, uom, sort, applies_to)
select t.id, v.code, v.name, 'CFS purchase', v.uom, v.sort, 'purchase' from public.tenants t, (values
  ('buy_destuffing', 'DESTUFFING CHARGES', 'TON', 300), ('buy_empty_lift', 'EMPTY LIFT ON / LIFT OFF CHARGES', 'NOS', 301), ('buy_loaded_lift', 'LOADED LIFT ON / LIFT OFF CHARGES', 'NOS', 302),
  ('buy_empty_tpt_10', 'EMPTY CONTAINER TRANSPORTATION (UP TO 10 KM)', 'NOS', 303), ('buy_empty_tpt_25', 'EMPTY CONTAINER TRANSPORTATION (10 TO 25 KM)', 'NOS', 304), ('buy_ceiling', 'CEILING CHARGES, LIFT ON / LIFT OFF', 'NOS', 305),
  ('buy_empty_rent', 'GROUND RENT, EMPTY CONTAINER', 'DAY', 306)) v(code, name, uom, sort)
where public.is_fedrex_tenant(t.id) on conflict (tenant_id, code) do update set active = true;

alter table public.cfs_noc add column if not exists valid_to date;
insert into public._functions_before (migration, signature, body) select 3906, '(noc note ' || id || ')', noc_note from public.cfs_partners where code = 'DRT' and noc_note is not null;
update public.cfs_partners set noc_note = 'Letter to Container Corporation of India, as in Sandesh''s NOC file 2024 to 2026: BL, consignee, CHA, Bill of Entry, NOC and gate pass valid till, containers' where code = 'DRT' and noc_note like '%sample still needed%';

insert into public._functions_before (migration, signature, body) values (3906, '(done)', 'select 1');
notify pgrst, 'reload schema';
