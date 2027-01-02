-- 4500: every party name is saved in CAPITALS, whatever is typed (Ameya, 31 Dec: "all parties should have their
-- names in CAPS everywhere, no matter if it is input in small letters").
-- Covers all three companies (RKS, Kinetic, Fedrex):
--   masters: parties (customers), lines, chas, vendors, agents, cfs_customers, cfs_vendors, cfs_lines, cfs_parties
--   copies of those names on bookings, freight shipments, invoices, bills, notes, quotations, enquiries, portal saved
--   parties and the Fedrex job orders, invoices, NOCs, tariffs, bills, notes and advances.
-- Shipper / consignee / notify party boxes hold the name and the address, so only their FIRST LINE is capitalised.
-- Addresses, GSTIN and every other field are left alone.
--
-- 1. A trigger a000_party_name_caps on each table turns the name into capitals on insert, and on update only when that
--    name column itself changed (so an untouched name on an issued invoice or a closed booking never trips its guard).
--    It is named a000_ so it runs before every other BEFORE trigger (a00_assign_party_code, a0_guard_tab_edit,
--    aa_guard_identity_fields, aa_route_master_change ...), which then see the capitalised name.
-- 2. Existing names are converted once. Each table that has a name to change has its own triggers switched off for
--    that one update (no approvals, no "party changed" mails, no audit noise, no issued-invoice guard), and every old
--    value is kept in _caps_4500_before so 4500_undo.sql can put it back.
-- Names that become the same once capitalised are NOT merged (Fedrex: two "MOHIT INTERNATIONAL" customers, two
-- "INTERGLOBE AVIATION LIMITED" vendors). No unique index clashes: the unique name indexes already use lower().
-- Run once. Proof: supabase/proofs/4500_proof.sql. Undo: 4500_undo.sql.

set local lock_timeout = '5s';

do $once$
begin
  if exists (select 1 from public._functions_before where migration = 4500 and signature = '(done)') then
    raise exception '4500 has already been run';
  end if;
  if not exists (select 1 from public._functions_before where migration = 4097 and signature = '(done)') then
    raise exception 'Run 4097 first';
  end if;
end $once$;

-- Which columns hold a party name. A leading ^ means "a box with the name on the first line and the address below".
create or replace function public._party_name_caps_spec()
returns table (tbl text, cols text[])
language sql immutable set search_path = public as $$
  values
  ('parties', array['legal_name', 'display_name']),
  ('lines', array['name']),
  ('chas', array['name']),
  ('vendors', array['name']),
  ('agents', array['name', 'legal_name']),
  ('cfs_customers', array['name', 'legal_name']),
  ('cfs_vendors', array['name', 'legal_name']),
  ('cfs_lines', array['name']),
  ('cfs_parties', array['name']),
  ('bookings', array['booking_party_name', '^shipper', '^consignee', '^notify_party', 'shipping_line', 'transshipment_agent']),
  ('ff_shipments', array['customer_name', '^shipper', '^consignee', '^notify_party', 'line_name', 'agent_name', 'origin_agent_name', 'destination_agent_name', 'cha_name', 'carrier_name', 'transshipment_agent']),
  ('invoices', array['party_name']),
  ('vendor_bills', array['vendor_name']),
  ('sales_purchase_docs', array['vendor']),
  ('agent_debit_notes', array['bill_to_name']),
  ('kl_agent_notes', array['bill_to_name']),
  ('soa_rebate_invoices', array['bill_to_name']),
  ('ff_vendor_lines', array['vendor_name']),
  ('quotations', array['customer_name']),
  ('enquiries', array['customer_name']),
  ('portal_saved_parties', array['name']),
  ('cfs_job_orders', array['customer_name', '^shipper', '^consignee', '^notify_party', 'line', 'cha']),
  ('cfs_invoices', array['customer_name', 'cha_name', '^consignee_name', 'line_name']),
  ('cfs_noc', array['cha', '^consignee', 'line']),
  ('cfs_tariffs', array['customer_name']),
  ('cfs_bills', array['vendor_name']),
  ('cfs_notes', array['party_name']),
  ('cfs_advances', array['customer_name'])
$$;

-- Capitals for the first line only; the address lines below keep their case.
create or replace function public._caps_first_line(v text)
returns text language sql immutable set search_path = public as $$
  select case
    when v is null then null
    when position(E'\n' in v) = 0 then upper(v)
    else upper(split_part(v, E'\n', 1)) || substr(v, position(E'\n' in v))
  end
$$;

create or replace function public._caps_party_value(v text, first_line boolean)
returns text language sql immutable set search_path = public as $$
  select case when first_line then public._caps_first_line(v) else upper(v) end
$$;

-- One trigger function for every table; its arguments are the name columns (^ for first line only).
create or replace function public.tg_party_name_caps()
returns trigger language plpgsql set search_path = public as $$
declare
  j jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  d jsonb := '{}'::jsonb;
  a text; col text; fl boolean; v text; nv text;
begin
  foreach a in array tg_argv loop
    fl := left(a, 1) = '^';
    col := case when fl then substr(a, 2) else a end;
    v := j ->> col;
    continue when v is null;
    continue when tg_op = 'UPDATE' and (o ->> col) is not distinct from v;   -- name not touched: leave it
    nv := public._caps_party_value(v, fl);
    if nv is distinct from v then d := d || jsonb_build_object(col, nv); end if;
  end loop;
  if d <> '{}'::jsonb then
    new := jsonb_populate_record(new, d);   -- only the changed text columns go through
  end if;
  return new;
end
$$;

revoke all on function public.tg_party_name_caps() from public, anon, authenticated;
-- the trigger calls these as whoever is saving, so they must be callable by every login
grant execute on function public._caps_first_line(text), public._caps_party_value(text, boolean) to anon, authenticated, service_role;

-- How many party names are still not in capitals (used by the proof; should be 0 after this runs).
create or replace function public._party_names_left_lower()
returns bigint language plpgsql stable set search_path = public as $$
declare s record; a text; n bigint; total bigint := 0;
begin
  for s in select * from public._party_name_caps_spec() loop
    foreach a in array s.cols loop
      execute format('select count(*) from public.%I where %I is distinct from public._caps_party_value(%I, %L)',
                     s.tbl, ltrim(a, '^'), ltrim(a, '^'), left(a, 1) = '^') into n;
      total := total + n;
    end loop;
  end loop;
  return total;
end
$$;
revoke all on function public._party_names_left_lower() from public, anon, authenticated;

-- Old values, for the undo.
create table public._caps_4500_before (
  tbl text not null,
  row_id text not null,
  col text not null,
  old text,
  primary key (tbl, row_id, col)
);
alter table public._caps_4500_before enable row level security;
revoke all on public._caps_4500_before from public, anon, authenticated;

-- Convert what is there now.
do $conv$
declare
  s record; a text; col text; fl boolean; n bigint; total bigint := 0; cond text; sets text;
begin
  for s in select * from public._party_name_caps_spec() loop
    cond := ''; sets := '';
    foreach a in array s.cols loop
      fl := left(a, 1) = '^';
      col := case when fl then substr(a, 2) else a end;
      cond := cond || case when cond = '' then '' else ' or ' end
        || format('%1$I is distinct from public._caps_party_value(%1$I, %2$L)', col, fl);
      sets := sets || case when sets = '' then '' else ', ' end
        || format('%1$I = public._caps_party_value(%1$I, %2$L)', col, fl);
    end loop;

    execute format('select count(*) from public.%I where %s', s.tbl, cond) into n;
    continue when n = 0;

    -- keep every old value that is about to change
    foreach a in array s.cols loop
      fl := left(a, 1) = '^';
      col := case when fl then substr(a, 2) else a end;
      execute format(
        'insert into public._caps_4500_before (tbl, row_id, col, old)
           select %1$L, id::text, %2$L, %2$I from public.%1$I
            where %2$I is distinct from public._caps_party_value(%2$I, %3$L)',
        s.tbl, col, fl);
    end loop;

    execute format('alter table public.%I disable trigger user', s.tbl);
    execute format('update public.%I set %s where %s', s.tbl, sets, cond);
    get diagnostics n = row_count;
    execute format('alter table public.%I enable trigger user', s.tbl);
    raise notice '4500: % rows capitalised in %', n, s.tbl;
    total := total + n;
  end loop;
  raise notice '4500: % rows capitalised in all', total;
end
$conv$;

-- From now on, every insert or name change is capitalised.
do $trg$
declare s record; a text; ucols text := ''; args text := '';
begin
  for s in select * from public._party_name_caps_spec() loop
    ucols := ''; args := '';
    foreach a in array s.cols loop
      ucols := ucols || case when ucols = '' then '' else ', ' end || quote_ident(ltrim(a, '^'));
      args  := args  || case when args  = '' then '' else ', ' end || quote_literal(a);
    end loop;
    execute format('drop trigger if exists a000_party_name_caps on public.%I', s.tbl);
    execute format(
      'create trigger a000_party_name_caps before insert or update of %s on public.%I
         for each row execute function public.tg_party_name_caps(%s)',
      ucols, s.tbl, args);
  end loop;
end
$trg$;

insert into public._functions_before (migration, signature, body) values (4500, '(done)', 'select 1');
notify pgrst, 'reload schema';
