-- 0244: go-live cleanup (Ameya, 7 Dec): delete all test data in both companies, reset RKS counters, keep every login.
-- Siddharth via Ameya (7 Dec): "remove all": every RKS booking and quotation goes too (incl. RKSF2627000011 NITCO and
-- RKSQ2627000025). The unsure Kinetic records stay (not Siddharth's company). CANNOT BE UNDONE (a copy of every deleted row goes to schema test_archive first).
-- v_dry = true: counts everything, then stops with an error so nothing changes. Set false only to apply.
--
-- Deleted (roots, then every row that hangs off them by a foreign key, deepest first):
--   RKS:     ff_shipments flagged test (RKSF2627000001-07, 09, 10, 12, 13, 14, ZZTEST-FF-1); all invoices flagged test
--            (311: ERP-0001..0195, PF2627-0001..0107, CN2627-0001..0004, DN2627-0001..0004) and receipts flagged test;
--            parties TEST RKS Party, PTY-00234/235/236 (ZZTEST5); agent ZZTEST AGENT; quotations RKSQ2627000013/14/15;
--            vessel ZZTEST5 and its voyages; lines named ZZTEST5*; every RKS approval, notification, outbox row and
--            work item except those about RKSF2627000011.
--   Kinetic: ff_shipments KINFF-0034/35; the 8 bookings flagged test; the 7 invoices flagged test;
--            the 2 test parties no portal login uses (TESTTTTT PTY-00232, TEST OTHER CUSTOMER); approvals about them.
-- Kept ("unsure", Kinetic only): Kinetic
--   ZZPH3-* shipments (7, not flagged); the 5 Kinetic bookings not flagged test; the Kinetic invoice not flagged test.
-- Kept (logins): every staff user, membership and profile; the 5 Kinetic portal logins and the 3 test parties and
--   2 test agents they sign in as.
-- Counters (RKS, FY 2627): booking, quotation, invoice/PF/CN/DN/CAN/DO/FC/HBL draft/JO all back to 0 (no RKS record left). Kinetic counters unchanged (unflagged Kinetic records stay). Party codes need no
--   reset: the next code is max+1 (0237), so it becomes PTY-00234 again.
-- Stops with an error, deleting nothing, if the cascade would reach any booking, invoice, party, agent or quotation
-- that is not in the lists above.
do $$
declare
  v_dry boolean := false;   -- applied on Ameya's yes, 7 Dec 2026
  v_rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';
  v_kin uuid := '346b813c-572d-487a-ba55-e800f04753fd';
  v_keep_ff uuid := null; r record; v_depth int := 0; v_found int; v_n bigint; v_counts jsonb := '{}'::jsonb; v_bad text; v_extra jsonb := '{}'::jsonb;
begin
  create temp table _ct (tbl text not null, row_id tid not null, depth int not null) on commit drop;
  create temp table _root (tbl text not null, row_id tid not null) on commit drop;
  -- roots
  insert into _root select 'ff_shipments', ctid from public.ff_shipments where (tenant_id = v_kin and is_test) or tenant_id = v_rks;
  insert into _root select 'bookings', ctid from public.bookings where tenant_id in (v_rks, v_kin) and is_test;
  insert into _root select 'invoices', ctid from public.invoices where tenant_id in (v_rks, v_kin) and is_test;
  insert into _root select 'invoice_receipts', ctid from public.invoice_receipts where tenant_id in (v_rks, v_kin) and is_test;
  insert into _root select 'agents', ctid from public.agents a where (a.tenant_id = v_kin and a.is_test and not exists (select 1 from public.portal_accounts x where (to_jsonb(x)->>'agent_id')::uuid = a.id)) or (a.tenant_id = v_rks and (a.is_test or to_jsonb(a)->>'name' = 'ZZTEST AGENT'));
  insert into _root select 'parties', ctid from public.parties p
   where p.merged_into is null and (
         (p.tenant_id = v_rks and (p.is_test or p.code in ('PTY-00234', 'PTY-00235', 'PTY-00236')))
      or (p.tenant_id = v_kin and p.is_test and not exists (select 1 from public.portal_accounts x where (to_jsonb(x)->>'party_id')::uuid = p.id)));
  insert into _root select 'quotations', ctid from public.quotations q where q.tenant_id = v_rks;
  insert into _root select 'vessels', ctid from public.vessels v where to_jsonb(v)->>'name' ~ '^ZZTEST5';
  insert into _root select 'lines', ctid from public.lines l where to_jsonb(l)->>'name' ~ '^ZZTEST5';
  insert into _ct select tbl, row_id, 0 from _root;
  -- everything that hangs off them by a foreign key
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
  -- safety: the cascade must not reach a record that is not a chosen root
  select string_agg(distinct c.tbl, ', ') into v_bad from _ct c
   where c.tbl in ('ff_shipments', 'bookings', 'invoices', 'parties', 'agents', 'quotations', 'portal_accounts', 'profiles', 'memberships')
     and not exists (select 1 from _root x where x.tbl = c.tbl and x.row_id = c.row_id);
  if v_bad is not null then raise exception 'Stopped: the cascade reaches records that are not test roots in: %. Nothing deleted.', v_bad; end if;
  -- rows linked by id text, not by a foreign key: RKS approvals/notifications/outbox/work items (all made by testing, except about NITCO);
  -- Kinetic approvals about a deleted record
  create temp table _gone_ids on commit drop as
    select (to_jsonb(s)->>'id') id from public.ff_shipments s where s.ctid in (select row_id from _ct where tbl = 'ff_shipments')
    union select id::text from public.bookings where ctid in (select row_id from _ct where tbl = 'bookings')
    union select id::text from public.invoices where ctid in (select row_id from _ct where tbl = 'invoices')
    union select id::text from public.parties where ctid in (select row_id from _ct where tbl = 'parties')
    union select id::text from public.agents where ctid in (select row_id from _ct where tbl = 'agents');
  insert into _ct select 'approvals', a.ctid, 99 from public.approvals a
   where not exists (select 1 from _ct x where x.tbl = 'approvals' and x.row_id = a.ctid)
     and ((a.tenant_id = v_rks and coalesce(a.entity_id, '') <> coalesce(v_keep_ff::text, '-') and a.booking_id is distinct from v_keep_ff)
       or (a.tenant_id = v_kin and a.entity_id in (select id from _gone_ids)));
  insert into _ct select 'notification_reads', n.ctid, 100 from public.notification_reads n
   where to_jsonb(n)->>'notification_id' in (select id::text from public.notifications where tenant_id = v_rks);
  insert into _ct select 'notifications', n.ctid, 99 from public.notifications n where n.tenant_id = v_rks and coalesce(n.link, '') not like '%' || coalesce(v_keep_ff::text, '-') || '%'
     and not exists (select 1 from _ct x where x.tbl = 'notifications' and x.row_id = n.ctid);
  insert into _ct select 'notification_outbox', n.ctid, 99 from public.notification_outbox n where n.tenant_id = v_rks and coalesce(n.entity_id::text, '') <> coalesce(v_keep_ff::text, '-')
     and not exists (select 1 from _ct x where x.tbl = 'notification_outbox' and x.row_id = n.ctid);
  insert into _ct select 'work_items', w.ctid, 99 from public.work_items w where w.tenant_id = v_rks and w.ff_shipment_id is distinct from v_keep_ff
     and not exists (select 1 from _ct x where x.tbl = 'work_items' and x.row_id = w.ctid);
  for r in select tbl, count(*) n from _ct group by tbl order by tbl loop v_counts := v_counts || jsonb_build_object(r.tbl, r.n); end loop;
  if v_dry then raise exception 'DRY RUN, nothing changed. Would delete: %', v_counts; end if;

  -- archive, then delete deepest first
  create schema if not exists test_archive;
  for r in select tbl from _ct group by tbl loop
    execute format('create table if not exists test_archive.%I (like public.%I)', r.tbl, r.tbl);
    execute format('insert into test_archive.%I select * from public.%I where ctid in (select row_id from _ct where tbl = %L)', r.tbl, r.tbl, r.tbl);
  end loop;
  -- Every trigger stays on (guards and the per-row audit). Rows are deleted by their primary key, not their physical address: an
  -- update by a trigger during the run (or the reopen below) moves a row, and a ctid would then miss it.
  create temp table _del (tbl text not null, keyx text not null, rid text not null, depth int not null) on commit drop;
  for r in select distinct tbl from _ct loop
    -- the row key is the table's primary key (id for most; tenant_id + agent_id for soa_column_maps)
    select 'row(' || string_agg('t.' || quote_ident(a.attname), ', ' order by array_position(i.indkey::int2[], a.attnum)) || ')::text' into v_bad
      from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname = 'public'
      join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey)
     where c.relname = r.tbl and i.indisprimary;
    if v_bad is null then raise exception 'Table % has no primary key; stopped, nothing deleted.', r.tbl; end if;
    execute format('insert into _del select %L, %L, %s, c.depth from public.%I t join _ct c on c.tbl = %L and c.row_id = t.ctid', r.tbl, v_bad, v_bad, r.tbl, r.tbl);
  end loop;
  v_bad := null;
  -- The test SOA months that are Completed/Finalised are first set to Reopened through the SOA system switch (app.soa_fn,
  -- as the app's own reopen does), so their lines can be deleted.
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months t set status = 'Reopened' where row(t.id)::text in (select rid from _del where tbl = 'soa_months') and status in ('Completed', 'Finalised');
  perform set_config('app.soa_fn', '', true);
  perform set_config('app.go_live_clear', '1', true);
  perform set_config('app.booking_close', '1', true);
  perform set_config('app.erp_invoice_fn', '1', true);
  -- deepest first; a table still referenced by a row deleted later is retried on the next pass (up to 20 passes)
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
  -- nothing chosen may be left behind
  for r in select tbl, max(keyx) k from _del group by tbl loop
    execute format('select count(*) from public.%I t where %s in (select rid from _del where tbl = %L)', r.tbl, r.k, r.tbl) into v_n;
    if v_n > 0 then raise exception 'Stopped: % rows of % were not deleted; everything rolled back.', v_n, r.tbl; end if;
  end loop;
  if exists (select 1 from public.ff_shipments where tenant_id = v_rks) or exists (select 1 from public.invoices where tenant_id = v_rks) then
    raise exception 'Stopped: RKS bookings or invoices are left; everything rolled back.';
  end if;
  perform set_config('app.go_live_clear', '', true);
  -- counters (RKS, FY 2627); never below the highest number kept
  update public.document_sequences set last_value = 0 where tenant_id = v_rks and fy_code = '2627'
     and series in ('erp_invoice', 'rks_pf', 'rks_cn', 'rks_dn', 'rks_can', 'rks_dor', 'rks_fc', 'rks_hbld', 'rks_jo');
  update public.document_sequences set last_value = 0 where tenant_id = v_rks and fy_code = '2627' and series in ('ff_shipment', 'rks_quotation');
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_role, new_data)
    values (v_rks, 'golive_test_cleanup', null, 'DELETE', 'admin', jsonb_build_object('migration', '0244', 'archived_to', 'test_archive', 'counts', v_counts));
end $$;
