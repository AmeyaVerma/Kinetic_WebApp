-- 1283 (17 Dec): fold RKS duplicate parties into one record each.
-- Ameya asked to merge duplicate parties (RKS only). The sets below were checked on live on 17 Dec:
--   ROYALE IMPEX   keep PTY-00062 (GSTIN 26AAEFR9752Q1ZB, PAN, IEC, address). Fold PTY-00241 "ROYAL IMPEX" (DSR load placeholder,
--                  booking party on RKSF2627000025/027/044/048/049, where 00062 is already the consignee) and PTY-00273 "ROYALE IMPEX"
--                  (added from a booking on 14 Dec, notify on 044).
--   SHAYNA GROUPS  keep PTY-00272 (GSTIN, 3 bookings, 1 invoice). Fold PTY-00236 "SHAYNA" (DSR load placeholder, nothing on it).
--   NAVROZ IMPEX   keep PTY-00099 (GSTIN, PAN, IEC). Fold PTY-00100 (same Rajula address, nothing on it).
--   FOREMOST       keep PTY-00110 (GSTIN, 1 booking). Fold PTY-00258 "Foremost Marbles" (PAN typed as "sasa", nothing on it).
--   SHRI DUTT      keep PTY-00038 (full address). Fold PTY-00034 "SHRIDUTT INDIA PVT.LTD" (address "india").
--   SHRI VENUE     keep PTY-00228 "SHRI VENUE EXPORTS." Fold PTY-00111 "M/S. SHRI VENUE EXPORTS." (same Dadasaheb Phalke Rd address; its phone is kept).
--   GUJARAT PEANUT keep PTY-00153 "GUJARAT PEANUT AND AGRI PRODUCTS LIMITED". Fold the misspelt PTY-00151 and PTY-00150 (same Imperial Heights, Rajkot address).
-- Left out on purpose (ask before adding): PTY-00152 Gujarat Peanut Products Ltd, R D Shipping 00076/00077, R.B. / R.B.I. Group 00075/00074,
-- Iran Stone Co / Iranstone Hall 00136/00135. Not the same company: Asia Pacific Marbles 00199/00200 (different GSTIN and PAN), Shri Ram 00035/00036.
--
-- What it does, for each folded record:
--   * every reference moves to the kept record: every single-column foreign key to parties (found from the catalogue, so new
--     tables are covered), plus the id columns with no foreign key: ff_shipments.customer_id, bookings.booking_party_id /
--     origin_agent_id / destination_agent_id, portal_login_requests.party_id, quotations.customer_id, leads.customer_id.
--   * ff_shipments.customer_name (and legacy bookings.booking_party_name) that read the folded name now read the kept name.
--     The printed consignee / notify text on bookings is not touched.
--   * the kept record gets the folded names as aliases, the folded roles, and any blank address / city / state / PIN / email /
--     phone filled from the folded record. Legal name, GSTIN, PAN and IEC are not touched.
--   * the folded record stays (history and audit still point at it) with merged_into = kept record, status Inactive, and a remark.
-- Every changed value and both party rows are kept in public._fix_1283 so 1283_undo.sql can put them back.
-- All or nothing: any name mismatch, already-merged record or unique clash stops the whole file.
begin;

create table if not exists public._fix_1283 (
  kind text not null,          -- 'ref' = one column value on one row, 'party' = a whole parties row before the change
  tbl text not null, col text not null, row_id uuid not null,
  old_value text, old_row jsonb,
  primary key (kind, tbl, col, row_id));
alter table public._fix_1283 enable row level security; -- no policies: only the database owner reads it

create temp table m_1283 (keep_code text, keep_name text, drop_code text, drop_name text) on commit drop;
insert into m_1283 values
  ('PTY-00062', 'ROYALE  IMPEX',                           'PTY-00241', 'ROYAL IMPEX'),
  ('PTY-00062', 'ROYALE  IMPEX',                           'PTY-00273', 'ROYALE IMPEX'),
  ('PTY-00272', 'SHAYNA GROUPS',                           'PTY-00236', 'SHAYNA'),
  ('PTY-00099', 'NAVROZ IMPEX PVT LTD',                    'PTY-00100', 'NAVROZ IMPEX'),
  ('PTY-00110', 'M/S.FOREMOST  MARBLES',                   'PTY-00258', 'Foremost Marbles'),
  ('PTY-00038', 'SHRI DUTT INDIA PRIVATE LIMITED',         'PTY-00034', 'SHRIDUTT INDIA PVT.LTD'),
  ('PTY-00228', 'SHRI  VENUE EXPORTS.',                    'PTY-00111', 'M/S. SHRI VENUE EXPORTS.'),
  ('PTY-00153', 'GUJARAT PEANUT AND AGRI PRODUCTS LIMITED','PTY-00151', 'GUJRAT PEANUT AND AGRI PRODUCTS LIMITED'),
  ('PTY-00153', 'GUJARAT PEANUT AND AGRI PRODUCTS LIMITED','PTY-00150', 'GUJRAT PEANUTS');

do $$
declare
  v_rks uuid := (select id from public.tenants where name = 'RKS Global Logistics');
  m record; k public.parties%rowtype; d public.parties%rowtype; c record; v_name text;
begin
  if v_rks is null then raise exception 'RKS tenant not found'; end if;
  perform set_config('app.identity_apply', '1', true);

  -- reference columns: single-column foreign keys to parties + the id columns that have no foreign key
  create temp table c_1283 on commit drop as
    select fk.conrelid::regclass::text as tbl, a.attname::text as col, format_type(a.atttypid, a.atttypmod) as typ
      from pg_constraint fk join pg_attribute a on a.attrelid = fk.conrelid and a.attnum = fk.conkey[1]
     where fk.confrelid = 'public.parties'::regclass and fk.contype = 'f' and array_length(fk.conkey, 1) = 1
    union
    select x.tbl, x.col, format_type(a.atttypid, a.atttypmod)
      from (values ('ff_shipments', 'customer_id'), ('bookings', 'booking_party_id'), ('bookings', 'origin_agent_id'),
                   ('bookings', 'destination_agent_id'), ('portal_login_requests', 'party_id'), ('quotations', 'customer_id'),
                   ('leads', 'customer_id')) x(tbl, col)
      join pg_attribute a on a.attrelid = ('public.' || x.tbl)::regclass and a.attname = x.col and not a.attisdropped;

  for m in select * from m_1283 loop
    select * into k from public.parties where tenant_id = v_rks and code = m.keep_code;
    select * into d from public.parties where tenant_id = v_rks and code = m.drop_code;
    if k.id is null or d.id is null then raise exception '% or % not found under RKS', m.keep_code, m.drop_code; end if;
    if k.merged_into is not null or d.merged_into is not null then raise exception '% or % is already merged', m.keep_code, m.drop_code; end if;
    if coalesce(k.legal_name, k.display_name) is distinct from m.keep_name then raise exception '% is now named %, not %', m.keep_code, coalesce(k.legal_name, k.display_name), m.keep_name; end if;
    if coalesce(d.legal_name, d.display_name) is distinct from m.drop_name then raise exception '% is now named %, not %', m.drop_code, coalesce(d.legal_name, d.display_name), m.drop_name; end if;
    if k.is_test is distinct from d.is_test then raise exception 'test and real party mixed: % / %', m.keep_code, m.drop_code; end if;

    insert into public._fix_1283 (kind, tbl, col, row_id, old_row) values ('party', 'parties', '*', k.id, to_jsonb(k)) on conflict do nothing;
    insert into public._fix_1283 (kind, tbl, col, row_id, old_row) values ('party', 'parties', '*', d.id, to_jsonb(d)) on conflict do nothing;

    -- pass 1: record every value that will change (before any update, since triggers change customer_id along with booking_party_id)
    for c in select * from c_1283 loop
      execute format('insert into public._fix_1283 (kind, tbl, col, row_id, old_value) select ''ref'', %L, %L, id, %I::text from public.%I where %I::text = $1 on conflict do nothing',
                     c.tbl, c.col, c.col, c.tbl, c.col) using d.id::text;
    end loop;
    v_name := coalesce(nullif(trim(k.display_name), ''), k.legal_name);
    insert into public._fix_1283 (kind, tbl, col, row_id, old_value)
      select 'ref', 'ff_shipments', 'customer_name', s.id, s.customer_name from public.ff_shipments s
       where s.booking_party_id = d.id and upper(trim(s.customer_name)) in (upper(trim(d.display_name)), upper(trim(d.legal_name)))
      on conflict do nothing;
    insert into public._fix_1283 (kind, tbl, col, row_id, old_value)
      select 'ref', 'bookings', 'booking_party_name', b.id, b.booking_party_name from public.bookings b
       where b.booking_party_id = d.id::text and upper(trim(b.booking_party_name)) in (upper(trim(d.display_name)), upper(trim(d.legal_name)))
      on conflict do nothing;

    -- pass 2: move them
    update public.ff_shipments s set customer_name = v_name
     where s.booking_party_id = d.id and upper(trim(s.customer_name)) in (upper(trim(d.display_name)), upper(trim(d.legal_name)));
    update public.bookings b set booking_party_name = v_name
     where b.booking_party_id = d.id::text and upper(trim(b.booking_party_name)) in (upper(trim(d.display_name)), upper(trim(d.legal_name)));
    for c in select * from c_1283 loop
      execute format('update public.%I set %I = cast($1 as %s) where %I::text = $2', c.tbl, c.col, c.typ, c.col) using k.id::text, d.id::text;
    end loop;

    -- kept record: names as aliases, roles, blank contact fields filled
    update public.parties p set
      aliases = array(select distinct x from unnest(coalesce(p.aliases, '{}'::text[]) || array[d.legal_name, d.display_name] || coalesce(d.aliases, '{}'::text[])) x
                       where x is not null and trim(x) <> '' and upper(trim(x)) not in (upper(trim(coalesce(p.legal_name, ''))), upper(trim(coalesce(p.display_name, ''))))),
      roles = array(select distinct r from unnest(coalesce(p.roles, '{}'::text[]) || coalesce(d.roles, '{}'::text[])) r where r is not null),
      address_line = coalesce(nullif(trim(p.address_line), ''), d.address_line),
      address_raw  = coalesce(nullif(trim(p.address_raw), ''), d.address_raw),
      city         = coalesce(nullif(trim(p.city), ''), d.city),
      state        = coalesce(nullif(trim(p.state), ''), d.state),
      postal_code  = coalesce(nullif(trim(p.postal_code), ''), d.postal_code),
      email        = coalesce(nullif(trim(p.email), ''), d.email),
      phone        = coalesce(nullif(trim(p.phone), ''), d.phone),
      updated_at   = now()
     where p.id = k.id;

    -- folded record: kept for history, pointing at the kept one
    update public.parties set merged_into = k.id, status = 'Inactive', updated_at = now(),
           remarks = left(coalesce(remarks || E'\n', '') || 'Merged into ' || k.code || ' ' || coalesce(k.legal_name, k.display_name) || ' on 17 Dec 2026 (1283, duplicate party).', 2000)
     where id = d.id;
  end loop;
end $$;

commit;
