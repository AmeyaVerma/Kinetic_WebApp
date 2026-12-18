-- 1303 (17 Dec): Kinetic's same-name empty depot pairs become one depot each, and the seed test yards come out (audit K-F15).
-- Kinetic only. Data file. NOT APPLIED. Runs only on Ameya's yes. Same steps as the app's own merge_empty_depots(), which needs an
-- Admin login and so cannot run from a migration: branches, contacts and documents move to the kept depot (moved branches are not
-- primary), bookings move, the folded depot gets merged_into, status Inactive, review status Merged and a note.
--
-- Which one is kept: the imported YRD record. It has more links than the seed "d" record in every pair: its address, branch and contact
-- rows, and the fleet's depot text (public.containers.depot) is its exact name (e.g. 225 boxes say "SAI MARINE CONTAINER SERVICES").
-- The seed record's only links are on the 5 NVOCC test bookings. The kept record's name and code stay; it is set Active (the picker
-- shows Active depots only; today every YRD record is Inactive/"Needs review" and only the seed records show).
--
-- The 9 pairs (keep <- fold) and what moves (read on live 17 Dec):
--   1. YRD-00026 BHAVANI EMPTY DEPOT                      <- d6  Bhavani Empty Depot                         KLNVO2627000026 depot + empty yard
--   2. YRD-00023 CCIS BHAVANI DEPOT                       <- d11 CCIS Bhavani Depot                          KLNVO2627000025 depot + empty yard
--   3. YRD-00022 CCIS Keavy Victory Yard                  <- d9  CCIS Keavy Victory Yard                     KLNVO2627000028 depot + empty yard
--   4. YRD-00014 IRAN DEPOT - BND                         <- d10 Iran Depot — BND                            KLNVO2627000027 depot + empty yard
--   5. YRD-00009 KMP OVERSEAS PVT LTD                     <- d12 KMP Overseas Pvt Ltd                        nothing (seed says city Mundra, YRD says Dighode: YRD kept)
--   6. YRD-00008 SAI MARINE CONTAINER SERVICES            <- d7  Sai Marine Container Services               nothing
--   7. YRD-00006 SAI MARINE CONTAINER SERVICES(NSA DRY)   <- d4  Sai Marine Container Services (NSA Dry)     KLNVO2627000030 depot + empty yard
--   8. YRD-00005 SAI MARINE CONTAINER SERVICES(NSA REF)   <- d5  Sai Marine Container Services (NSA Reefer)  nothing
--   9. YRD-00028 TRANSWORLD EMPTY PARK MUNDRA             <- d13 Transworld Empty Park Mundra                nothing; kept record's blank city becomes "Mundra"
--   Rows changed: bookings.depot_id 5, bookings.empty_yard_id 5, empty_depots 18 (9 kept: status Active + blanks filled; 9 folded).
--   Pair 2 is not in the audit's list of 8; same name, same rule.
--
-- Test yards (seed records, no address):
--   d1 Nhava Sheva Empty Yard 1   nothing points at it  -> deleted (full row kept in _fix_1303)
--   d3 Panvel Container Yard      nothing points at it  -> deleted (full row kept in _fix_1303)
--   d2 Mundra Depot A             return depot of KLNVO2627000027 -> marked Inactive; 1308 deletes it at go-live after that booking.
--
-- Not merged (for Ameya): BHAVANI EMPTY DEPOT and CCIS BHAVANI DEPOT share one address but are two names; KEAVY CONTAINER TERMINAL -
--   DIGHODE(Victory yard) (YRD-00010) may be the same yard as CCIS Keavy Victory Yard; the two CMA CGM Mundra records and Global
--   Contcare yard 1/2 are different yards. The other ~19 YRD records stay Inactive/"Needs review" as imported.
--
-- Every changed row is kept in public._fix_1303 so 1303_undo.sql can put it back. Stops if any name/code differs from the list above.
begin;

create table if not exists public._fix_1303 (kind text not null, tbl text not null, col text not null, row_id uuid not null,
  old_value text, old_row jsonb, primary key (kind, tbl, col, row_id));
alter table public._fix_1303 enable row level security; -- no policies: only the database owner reads it

create temp table m_1303 (keep_code text, keep_name text, fold_code text, fold_name text, keep_id uuid, fold_id uuid) on commit drop;

do $$
declare
  v_kl uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  r record; c record; v_n int; v_links_keep int; v_links_fold int;
begin
  if not exists (select 1 from public.tenants where id = v_kl and name = 'Kinetic Line') then raise exception 'Kinetic Line tenant not found'; end if;
  perform set_config('app.master_change_apply', '1', true);

  insert into m_1303 (keep_code, keep_name, fold_code, fold_name) values
    ('YRD-00026', 'BHAVANI EMPTY DEPOT', 'd6', 'Bhavani Empty Depot'),
    ('YRD-00023', 'CCIS BHAVANI DEPOT', 'd11', 'CCIS Bhavani Depot'),
    ('YRD-00022', 'CCIS Keavy Victory Yard', 'd9', 'CCIS Keavy Victory Yard'),
    ('YRD-00014', 'IRAN DEPOT - BND', 'd10', 'Iran Depot — BND'),
    ('YRD-00009', 'KMP OVERSEAS PVT LTD', 'd12', 'KMP Overseas Pvt Ltd'),
    ('YRD-00008', 'SAI MARINE CONTAINER SERVICES', 'd7', 'Sai Marine Container Services'),
    ('YRD-00006', 'SAI MARINE CONTAINER SERVICES(NSA DRY)', 'd4', 'Sai Marine Container Services (NSA Dry)'),
    ('YRD-00005', 'SAI MARINE CONTAINER SERVICES(NSA REF)', 'd5', 'Sai Marine Container Services (NSA Reefer)'),
    ('YRD-00028', 'TRANSWORLD EMPTY PARK MUNDRA', 'd13', 'Transworld Empty Park Mundra');
  update m_1303 m set keep_id = (select id from public.empty_depots d where d.tenant_id = v_kl and d.code = m.keep_code and d.name = m.keep_name and d.merged_into is null and d.review_status <> 'Merged'),
                      fold_id = (select id from public.empty_depots d where d.tenant_id = v_kl and d.code = m.fold_code and d.name = m.fold_name and d.merged_into is null and d.review_status <> 'Merged');
  select count(*) into v_n from m_1303 where keep_id is null or fold_id is null;
  if v_n > 0 then raise exception '% depot pair(s) not found exactly as listed (or already merged); check names/codes', v_n; end if;

  -- the kept record must still have at least as many links as the folded one (fleet depot text + branch/contact/document rows + booking links)
  for r in select * from m_1303 loop
    select (select count(*) from public.containers x where x.tenant_id = v_kl and x.depot = r.keep_name)
         + (select count(*) from public.empty_depot_branches x where x.depot_id = r.keep_id) + (select count(*) from public.empty_depot_contacts x where x.depot_id = r.keep_id)
         + (select count(*) from public.empty_depot_documents x where x.depot_id = r.keep_id)
         + (select count(*) from public.bookings b where b.depot_id = r.keep_id or b.return_depot_id = r.keep_id or b.empty_yard_id = r.keep_id::text),
           (select count(*) from public.containers x where x.tenant_id = v_kl and x.depot = r.fold_name and r.fold_name <> r.keep_name)
         + (select count(*) from public.empty_depot_branches x where x.depot_id = r.fold_id) + (select count(*) from public.empty_depot_contacts x where x.depot_id = r.fold_id)
         + (select count(*) from public.empty_depot_documents x where x.depot_id = r.fold_id)
         + (select count(*) from public.bookings b where b.depot_id = r.fold_id) + (select count(*) from public.bookings b where b.return_depot_id = r.fold_id)
         + (select count(*) from public.bookings b where b.empty_yard_id = r.fold_id::text)
      into v_links_keep, v_links_fold;
    if v_links_keep < v_links_fold then
      raise exception '% now has fewer links (%) than % (%); decide the keeper again', r.keep_code, v_links_keep, r.fold_code, v_links_fold;
    end if;
  end loop;

  -- pass 1: record the depot rows as they are
  insert into public._fix_1303 (kind, tbl, col, row_id, old_row)
  select 'depot', 'empty_depots', '*', d.id, to_jsonb(d) from public.empty_depots d
   where d.id in (select keep_id from m_1303 union all select fold_id from m_1303) on conflict do nothing;

  -- pass 2: every column that points at a folded depot (single-column foreign keys, found from the catalog) plus bookings.empty_yard_id (text)
  for c in
    select cl.relname::text tbl, a.attname::text col, con.confdeltype::text del
      from pg_constraint con join pg_class cl on cl.oid = con.conrelid join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
     where con.contype = 'f' and con.confrelid = 'public.empty_depots'::regclass and cardinality(con.conkey) = 1
       and cl.relnamespace = 'public'::regnamespace and not (cl.relname = 'empty_depots' and a.attname = 'merged_into')
    union all select 'bookings', 'empty_yard_id', 'text'
  loop
    if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = c.tbl and column_name = 'id') then
      raise exception 'Table % has no id column; extend 1303 for it', c.tbl;
    end if;
    if c.del = 'text' then
      execute format('insert into public._fix_1303 (kind, tbl, col, row_id, old_value) select ''ref'', %L, %L, t.id, t.%I from public.%I t join m_1303 m on t.%I = m.fold_id::text on conflict do nothing',
                     c.tbl, c.col, c.col, c.tbl, c.col);
      execute format('update public.%I t set %I = m.keep_id::text from m_1303 m where t.%I = m.fold_id::text', c.tbl, c.col, c.col);
    elsif c.tbl = 'empty_depot_branches' then
      insert into public._fix_1303 (kind, tbl, col, row_id, old_value, old_row)
      select 'ref', 'empty_depot_branches', 'depot_id', t.id, t.depot_id::text, jsonb_build_object('is_primary', t.is_primary)
        from public.empty_depot_branches t join m_1303 m on t.depot_id = m.fold_id on conflict do nothing;
      update public.empty_depot_branches t set depot_id = m.keep_id, is_primary = false from m_1303 m where t.depot_id = m.fold_id;
    else
      execute format('insert into public._fix_1303 (kind, tbl, col, row_id, old_value) select ''ref'', %L, %L, t.id, t.%I::text from public.%I t join m_1303 m on t.%I = m.fold_id on conflict do nothing',
                     c.tbl, c.col, c.col, c.tbl, c.col);
      execute format('update public.%I t set %I = m.keep_id from m_1303 m where t.%I = m.fold_id', c.tbl, c.col, c.col);
    end if;
  end loop;

  -- pass 3: kept record Active, its blank fields filled from the folded one; folded record merged
  update public.empty_depots k set
         status = 'Active',
         city = coalesce(nullif(trim(k.city), ''), f.city),
         country = coalesce(nullif(trim(k.country), ''), f.country),
         address_line1 = coalesce(nullif(trim(k.address_line1), ''), f.address_line1),
         address_line2 = coalesce(nullif(trim(k.address_line2), ''), f.address_line2),
         pin_code = coalesce(nullif(trim(k.pin_code), ''), f.pin_code),
         state = coalesce(nullif(trim(k.state), ''), f.state),
         attn_name = coalesce(nullif(trim(k.attn_name), ''), f.attn_name),
         email = coalesce(nullif(trim(k.email), ''), f.email),
         phone = coalesce(nullif(trim(k.phone), ''), f.phone),
         pan = coalesce(nullif(trim(k.pan), ''), f.pan),
         sales_person = coalesce(nullif(trim(k.sales_person), ''), f.sales_person),
         default_instructions = case when cardinality(k.default_instructions) = 0 then f.default_instructions else k.default_instructions end
    from m_1303 m join public.empty_depots f on f.id = m.fold_id
   where k.id = m.keep_id;
  update public.empty_depots f set status = 'Inactive', review_status = 'Merged', merged_into = m.keep_id,
         review_note = 'Merged into ' || m.keep_name || ' (' || m.keep_code || ') by migration 1303 on 17 Dec 2026. Earlier note: ' || coalesce(f.review_note, 'none')
    from m_1303 m where f.id = m.fold_id;

  -- test yards
  for r in select * from (values ('d1', 'Nhava Sheva Empty Yard 1'), ('d3', 'Panvel Container Yard')) v(code, name) loop
    select count(*) into v_n from public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and d.name = r.name;
    if v_n <> 1 then raise exception 'Test yard % % not found exactly once', r.code, r.name; end if;
    -- anything pointing at it: stop rather than delete (guard_depot_delete also refuses for bookings)
    select (select count(*) from public.bookings b, public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and (b.depot_id = d.id or b.return_depot_id = d.id or b.empty_yard_id = d.id::text))
         + (select count(*) from public.containers x, public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and (x.current_depot_id = d.id or x.depot = d.name))
         + (select count(*) from public.empty_depot_branches x, public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and x.depot_id = d.id)
         + (select count(*) from public.empty_depot_contacts x, public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and x.depot_id = d.id)
         + (select count(*) from public.cro_documents x, public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and x.depot_id = d.id)
         + (select count(*) from public.container_events x, public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and x.depot_id = d.id)
         + (select count(*) from public.mnr_estimates x, public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and x.depot_id = d.id)
         + (select count(*) from public.kl_delivery_orders x, public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and x.empty_depot_id = d.id)
      into v_n;
    if v_n > 0 then raise exception 'Test yard % is now used (% link(s)); mark it Inactive instead', r.code, v_n; end if;
    insert into public._fix_1303 (kind, tbl, col, row_id, old_row)
    select 'deleted', 'empty_depots', '*', d.id, to_jsonb(d) from public.empty_depots d where d.tenant_id = v_kl and d.code = r.code on conflict do nothing;
    delete from public.empty_depots d where d.tenant_id = v_kl and d.code = r.code and d.name = r.name;
  end loop;

  insert into public._fix_1303 (kind, tbl, col, row_id, old_row)
  select 'depot', 'empty_depots', '*', d.id, to_jsonb(d) from public.empty_depots d
   where d.tenant_id = v_kl and d.code = 'd2' and d.name = 'Mundra Depot A' on conflict do nothing;
  update public.empty_depots set status = 'Inactive' where tenant_id = v_kl and code = 'd2' and name = 'Mundra Depot A';
end $$;

commit;
