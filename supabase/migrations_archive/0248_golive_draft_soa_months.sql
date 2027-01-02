-- 0248 (RKS go-live). Ameya, 7 Dec 2026: "Delete man". Deletes the 7 Draft SOA months left after 0244 (made in testing on real
-- agents Arkas, GNW, Gemline, Tirrena, 29 Nov - 5 Dec) and every row that hangs off them by a foreign key. The agents stay.
-- Archived to test_archive first; deletes by primary key, retried until the order works; stops if anything chosen is left.
do $$
declare v_rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; r record; v_depth int := 0; v_found int; v_n bigint; v_k text; v_counts jsonb := '{}'::jsonb;
begin
  create temp table _ct (tbl text not null, row_id tid not null, depth int not null) on commit drop;
  insert into _ct select 'soa_months', ctid, 0 from public.soa_months where tenant_id = v_rks and status = 'Draft';
  loop
    v_found := 0; v_depth := v_depth + 1;
    exit when v_depth > 12;
    for r in
      select ch.relname as child, pa.relname as parent, ca.attname as ccol, pak.attname as pcol
        from pg_constraint c
        join pg_class ch on ch.oid = c.conrelid join pg_namespace cn on cn.oid = ch.relnamespace and cn.nspname = 'public'
        join pg_class pa on pa.oid = c.confrelid join pg_namespace pn on pn.oid = pa.relnamespace and pn.nspname = 'public'
        join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = c.conkey[1]
        join pg_attribute pak on pak.attrelid = c.confrelid and pak.attnum = c.confkey[1]
       where c.contype = 'f' and array_length(c.conkey, 1) = 1 and pa.relname in (select distinct tbl from _ct) and ch.relname <> pa.relname
    loop
      execute format('insert into _ct select %L, c.ctid, %s from public.%I c join public.%I p on c.%I = p.%I where p.ctid in (select row_id from _ct where tbl = %L) and not exists (select 1 from _ct x where x.tbl = %L and x.row_id = c.ctid)',
        r.child, v_depth, r.child, r.parent, r.ccol, r.pcol, r.parent, r.child);
      get diagnostics v_n = row_count; v_found := v_found + v_n;
    end loop;
    exit when v_found = 0;
  end loop;
  if exists (select 1 from _ct where tbl in ('agents', 'parties', 'ff_shipments', 'invoices', 'memberships', 'profiles', 'portal_accounts')) then
    raise exception 'Stopped: the cascade reaches agents, parties, bookings, invoices or logins. Nothing deleted.';
  end if;
  for r in select tbl, count(*) n from _ct group by tbl loop v_counts := v_counts || jsonb_build_object(r.tbl, r.n); end loop;
  create schema if not exists test_archive;
  create temp table _del (tbl text not null, keyx text not null, rid text not null, depth int not null) on commit drop;
  for r in select distinct tbl from _ct loop
    execute format('create table if not exists test_archive.%I (like public.%I)', r.tbl, r.tbl);
    execute format('insert into test_archive.%I select * from public.%I where ctid in (select row_id from _ct where tbl = %L)', r.tbl, r.tbl, r.tbl);
    select 'row(' || string_agg('t.' || quote_ident(a.attname), ', ' order by array_position(i.indkey::int2[], a.attnum)) || ')::text' into v_k
      from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
      join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey)
     where c.relname = r.tbl and i.indisprimary;
    if v_k is null then raise exception 'Table % has no primary key; stopped, nothing deleted.', r.tbl; end if;
    execute format('insert into _del select %L, %L, %s, c.depth from public.%I t join _ct c on c.tbl = %L and c.row_id = t.ctid', r.tbl, v_k, v_k, r.tbl, r.tbl);
  end loop;
  perform set_config('app.go_live_clear', '1', true);
  for v_depth in 1..20 loop
    v_found := 0;
    for r in select tbl, max(keyx) k, max(depth) d from _del group by tbl order by max(depth) desc loop
      begin
        execute format('delete from public.%I t where %s in (select rid from _del where tbl = %L)', r.tbl, r.k, r.tbl);
      exception when foreign_key_violation or restrict_violation then
        v_found := v_found + 1;
      end;
    end loop;
    exit when v_found = 0;
  end loop;
  for r in select tbl, max(keyx) k from _del group by tbl loop
    execute format('select count(*) from public.%I t where %s in (select rid from _del where tbl = %L)', r.tbl, r.k, r.tbl) into v_n;
    if v_n > 0 then raise exception 'Stopped: % rows of % were not deleted; everything rolled back.', v_n, r.tbl; end if;
  end loop;
  perform set_config('app.go_live_clear', '', true);
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_role, new_data)
    values (v_rks, 'golive_test_cleanup', null, 'DELETE', 'admin', jsonb_build_object('migration', '0248', 'archived_to', 'test_archive', 'counts', v_counts));
end $$;
