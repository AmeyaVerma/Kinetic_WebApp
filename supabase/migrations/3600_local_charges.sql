-- A second run stops here and changes nothing; 3600_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3600 and signature = '(done)') then raise exception '3600 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3600 · Local charges for RKS and Kinetic (freight and NVOCC): what the customer pays per port, and one function that finds the rate
--
-- What: * lc_ports: the ports a company serves, picked from the sea port master. Empty at the start.
--       * lc_charges: the charges, tied to the Invoice items list. RKS: always from the list. Kinetic's list is empty today, so a charge may stand
--         without an item; it is tied by itself once an item of the same name exists.
--       * lc_rates: one row per charge, port, direction and start date; party_id empty = the standard rate, filled = that customer's own rate.
--         A row is never changed or deleted: a new date makes a new row, so older bookings keep their rates; a correction on the same date marks the
--         old row as replaced. "removed" ends a charge (or takes a customer back to the standard rate) from its date.
--       * _lc_resolve(): THE rate finder. The page, the PDF, the invoice and the invoice check all use it, and nothing else reads lc_rates for a rate.
--         Customer's own rate first, per container type, else the standard one. A rate that is not there is never 0: there is just no row.
-- Rights: Admins (Siddharth, Capt. Khurana, Seema, Ameya) see and change. Staff: one named right, local_charges.page.view, given to nobody; it lets
--         a person see the page, never change it. The tables have no direct access at all; everything goes through the functions.
--         These are selling prices. The buy is not here.
-- RKS and Kinetic only (ff_rules_tenant); Fedrex is refused.
-- Undo: 3600_undo.sql

create table if not exists public.lc_ports (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id),
  port_id    uuid not null references public.sea_ports(id) on delete restrict,
  active     boolean not null default true,
  added_by   uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (tenant_id, port_id)
);
create table if not exists public.lc_charges (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references public.tenants(id),
  name       text not null check (length(btrim(name)) between 1 and 200),
  item_id    uuid references public.invoice_items(id) on delete set null,
  sac        text,
  gst_rate   numeric(5,2) not null default 18 check (gst_rate between 0 and 100),   -- used only while the charge has no item
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists lc_charges_once on public.lc_charges (tenant_id, (public._bl_tight(name)));
create table if not exists public.lc_rates (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id),
  port_id         uuid not null references public.sea_ports(id) on delete restrict,
  direction       text not null check (direction in ('Export', 'Import')),
  party_id        uuid references public.parties(id) on delete restrict,             -- empty = standard
  charge_id       uuid not null references public.lc_charges(id) on delete restrict,
  per             text not null check (per in ('container', 'bl', 'shipment')),
  currency        text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  amount          numeric(14,2) check (amount >= 0),                                 -- per BL or per shipment
  amounts         jsonb not null default '{}'::jsonb,                                -- per container: {container type id: amount}
  sort            integer not null default 0,
  valid_from      date not null,
  valid_to        date,
  removed         boolean not null default false,
  created_by      uuid default auth.uid(),
  created_by_name text,
  created_at      timestamptz not null default clock_timestamp(),
  replaced_at     timestamptz,
  check (valid_to is null or valid_to >= valid_from),
  check (removed or per = 'container' or amount is not null)
);
create index if not exists lc_rates_find on public.lc_rates (tenant_id, port_id, direction, party_id, charge_id, valid_from desc) where replaced_at is null;
create index if not exists lc_rates_party on public.lc_rates (party_id) where party_id is not null;
create unique index if not exists lc_rates_one_a_day on public.lc_rates (tenant_id, port_id, direction, coalesce(party_id, '00000000-0000-0000-0000-000000000000'::uuid), charge_id, valid_from) where replaced_at is null;
-- who has a rate sheet open for editing (a mark of a few minutes, not a record)
create table if not exists public.lc_editing (
  scope text primary key, tenant_id uuid not null references public.tenants(id) on delete cascade, user_id uuid not null, name text, at timestamptz not null default now());

do $$ declare t text; begin
  foreach t in array array['lc_ports', 'lc_charges', 'lc_rates', 'lc_editing'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
  foreach t in array array['lc_ports', 'lc_charges', 'lc_rates'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
end $$;
-- a rate row keeps what was typed for good
create or replace function public.tg_lc_rates_keep() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Local charge rates are kept for good. Set a new rate instead.' using errcode = 'restrict_violation'; end if;
  -- the customer may change only when two customers are merged into one
  if to_jsonb(new) - '{replaced_at,party_id}'::text[] is distinct from to_jsonb(old) - '{replaced_at,party_id}'::text[] or (old.replaced_at is not null and new.replaced_at is distinct from old.replaced_at)
     or (old.party_id is null) <> (new.party_id is null) then
    raise exception 'A saved rate is not changed. Save a new one.' using errcode = 'restrict_violation'; end if;
  -- two customers merged, both with a rate from the same day: the customer that stays keeps his own, the other one stays in the history as replaced
  if new.party_id is distinct from old.party_id and new.replaced_at is null and exists (select 1 from public.lc_rates x where x.id <> new.id and x.tenant_id = new.tenant_id and x.port_id = new.port_id
       and x.direction = new.direction and x.party_id = new.party_id and x.charge_id = new.charge_id and x.valid_from = new.valid_from and x.replaced_at is null) then new.replaced_at := clock_timestamp(); end if;
  return new;
end $$;
revoke all on function public.tg_lc_rates_keep() from public, anon, authenticated;
drop trigger if exists lc_rates_keep on public.lc_rates;
create trigger lc_rates_keep before update or delete on public.lc_rates for each row execute function public.tg_lc_rates_keep();

-- ── the one named right ──
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('local_charges.page.view', 'both', 'Accounts / Invoicing', 'Local charges page (standard and customers'' own rates): see', 'view', null, 4314) on conflict (key) do nothing;
insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select 'local_charges.page.view', t.id, 'Local charges page (standard and customers'' own rates): see', 'Accounts / Invoicing', 'page', false, false, null, 4314
  from public.tenants t where public.ff_rules_tenant(t.id) on conflict (company_id, key) do nothing;

create or replace function public._lc_edit() returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public.auth_tenant_id();
begin
  if v is null or not public.ff_rules_tenant(v) or not public.is_admin() then raise exception 'Only an Admin can change local charges.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;
create or replace function public._lc_view() returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid := public.auth_tenant_id();
begin
  if v is null or not public.ff_rules_tenant(v) or not (public.is_admin() or public.holds_staff(auth.uid(), v, 'local_charges.page.view')) then
    raise exception 'You cannot open the local charges.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;

-- ── finding things ──
/* a container type written in any of the usual ways (20GP, 20 ft dry, 22G1, 40REF, 40HQ) -> the company's own type; null when it is not one */
create or replace function public._lc_type(p_ten uuid, p_text text) returns uuid language sql stable security definer set search_path to 'public' as $$
  with w as (select public._bl_tight(p_text) t),
       x as (select t, regexp_replace(regexp_replace(regexp_replace(t, '^(20|40|45)(REF|RE|REEFER)$', '\1RF'), '^(20|40|45)(DV|DC|ST|DRY)$', '\1GP'), '^(20|40|45)HQ$', '\1HC') s from w)
  select c.id from public.container_types c, x
   where c.tenant_id = p_ten and c.pending_by is null and x.t is not null
     and (public._bl_tight(c.name) in (x.t, x.s) or public._bl_tight(c.iso_code) = x.t or exists (select 1 from unnest(c.aliases) a where public._bl_tight(a) in (x.t, x.s)))
   order by c.active desc, public._bl_tight(c.name) = x.t desc, public._bl_tight(c.name) = x.s desc, c.created_at, c.id limit 1 $$;
/* a port written on a booking -> the sea port master; the name, its code, the name in brackets, then the only port whose name holds it (or that it holds) */
create or replace function public._lc_port(p_ten uuid, p_text text) returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid; v_n int; w text := upper(btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')));
begin
  if w = '' then return null; end if;
  select id into v from public.sea_ports p where p.tenant_id = p_ten and p.pending_by is null and (upper(btrim(p.name)) = w or upper(p.code) = w or upper(btrim(substring(p.name from '\(([^)]*)\)'))) = w)
   order by upper(btrim(p.name)) = w desc, p.code is null, p.created_at, p.id limit 1;
  if v is not null or length(w) < 4 then return v; end if;
  select count(*), min(id::text)::uuid into v_n, v from public.sea_ports p where p.tenant_id = p_ten and p.pending_by is null and length(btrim(p.name)) >= 4
     and (' ' || regexp_replace(upper(p.name), '[^A-Z0-9]+', ' ', 'g') || ' ' like '% ' || regexp_replace(w, '[^A-Z0-9]+', ' ', 'g') || ' %'
          or ' ' || regexp_replace(w, '[^A-Z0-9]+', ' ', 'g') || ' ' like '% ' || btrim(regexp_replace(upper(p.name), '[^A-Z0-9]+', ' ', 'g')) || ' %');
  return case when v_n = 1 then v end;
end $$;
/* the port id a booking holds -> this company's own port. Some Kinetic freight bookings point at the RKS list's port: then the same code or name in our own list. */
create or replace function public._lc_port_own(p_ten uuid, p_id uuid, p_text text) returns uuid language sql stable security definer set search_path to 'public' as $$
  select coalesce((select p.id from public.sea_ports p where p.id = p_id and p.tenant_id = p_ten),
                  (select public._lc_port(p_ten, p.code) from public.sea_ports p where p.id = p_id and p.code is not null),
                  (select public._lc_port(p_ten, p.name) from public.sea_ports p where p.id = p_id), public._lc_port(p_ten, p_text)) $$;
/* one charge written in two ways: "Terminal handling (THC)", "THC", "TERMINAL HANDLING CHARGE" and "... CHARGES" are the same */
create or replace function public._lc_key(p text) returns text language sql immutable set search_path to 'public' as $$
  select coalesce(public._bl_tight(regexp_replace(regexp_replace(regexp_replace(upper(coalesce(p, '')), '(TERMINAL HANDLING[A-Z ]*)\(THC\)', '\1'), '\mTHC\M', 'TERMINAL HANDLING', 'g'), '\m(CHARGES?|FEES?|COSTS?)\M', ' ', 'g')), public._bl_tight(p)) $$;
/* the Invoice item of a charge: the one it is tied to, else an active item of the same name */
create or replace function public._lc_item(p_ten uuid, p_item uuid, p_name text) returns uuid language sql stable security definer set search_path to 'public' as $$
  select coalesce((select i.id from public.invoice_items i where i.id = p_item and i.tenant_id = p_ten and i.active), public._rks_item_named(p_ten, p_name)) $$;

/* THE rate finder. p_type empty = every container type. One row per charge and container type (type empty = per BL or per shipment). */
create or replace function public._lc_resolve(p_ten uuid, p_party uuid, p_port uuid, p_dir text, p_type uuid, p_date date)
returns table (charge_id uuid, name text, item_id uuid, sac text, gst numeric, per text, currency text, type_id uuid, amount numeric, own boolean,
               valid_from date, valid_to date, sort int, std_amount numeric, std_currency text)
language sql stable security definer set search_path to 'public' as $$
  with cur as (
    select distinct on (r.party_id, r.charge_id) r.* from public.lc_rates r
     where r.tenant_id = p_ten and r.port_id = p_port and r.direction = p_dir and r.replaced_at is null and r.valid_from <= p_date and (r.party_id is null or r.party_id = p_party)
     order by r.party_id, r.charge_id, r.valid_from desc),
  live as (select * from cur where not removed and (valid_to is null or valid_to >= p_date)),
  cell as (
    select l.charge_id, l.party_id, l.per, l.currency, k.key::uuid type_id, (k.value)::numeric amount, l.valid_from, l.valid_to, l.sort
      from live l cross join lateral jsonb_each_text(l.amounts) k where l.per = 'container' and k.value is not null
    union all
    select l.charge_id, l.party_id, l.per, l.currency, null, l.amount, l.valid_from, l.valid_to, l.sort from live l where l.per <> 'container' and l.amount is not null),
  own as (select * from cell where party_id is not null),
  std as (select * from cell where party_id is null),
  pick as (
    select o.*, true is_own from own o
    union all
    select s.*, false from std s where not exists (select 1 from own o where o.charge_id = s.charge_id and (o.per <> s.per or o.type_id is not distinct from s.type_id)))
  select k.charge_id, coalesce(i.name, c.name), i.id, coalesce(nullif(btrim(i.sac_hsn), ''), c.sac), coalesce(i.gst_rate, c.gst_rate), k.per, k.currency, k.type_id, k.amount, k.is_own,
         k.valid_from, k.valid_to, coalesce((select min(l.sort) from live l where l.charge_id = k.charge_id and l.party_id is null), 10000 + k.sort), s.amount, s.currency
    from pick k join public.lc_charges c on c.id = k.charge_id
    left join public.invoice_items i on i.id = public._lc_item(p_ten, c.item_id, c.name)
    left join std s on s.charge_id = k.charge_id and s.per = k.per and s.type_id is not distinct from k.type_id
   where p_type is null or k.type_id is null or k.type_id = p_type
$$;

do $$ declare f text; begin
  foreach f in array array['_lc_edit()', '_lc_view()', '_lc_type(uuid,text)', '_lc_port(uuid,text)', '_lc_port_own(uuid,uuid,text)', '_lc_item(uuid,uuid,text)', '_lc_key(text)', '_lc_resolve(uuid,uuid,uuid,text,uuid,date)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
end $$;

insert into public._functions_before (migration, signature, body) values (3600, '(done)', 'select 1');
