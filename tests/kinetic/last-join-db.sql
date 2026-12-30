-- 3750 and 3751: messages about a container in plain words; a closed booking without its invoice says the same on its page as on the list of Accounts; the doors of the BL work (3720 to 3749) stay shut.
-- LOCAL copy with every migration; rolled back.   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/kinetic/last-join-db.sql
\set QUIET 1
begin;
create function pg_temp.eq(what text, got text, want text) returns void language plpgsql as $$ begin if got is distinct from want then raise exception '%: got %, wanted %', what, coalesce(got, 'nothing'), want; end if; end $$;
create function pg_temp.be(u uuid, t uuid default '346b813c-572d-487a-ba55-e800f04753fd') returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true); update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.said(q text) returns text language plpgsql as $$ begin execute q; return 'done'; exception when others then return sqlerrm; end $$;
do $$ declare
  k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  im uuid := gen_random_uuid(); ex uuid := gen_random_uuid(); f uuid[]; nv uuid := gen_random_uuid(); st text[] := array['available','empty_out','full_in','on_vessel','in_transshipment','discharged','full_out','empty_returned','damaged','off_hire','total_loss','hold','leased_out'];
  c uuid[]; i int; r text; j jsonb; g jsonb; n int := 0;
begin
  for i in 1..13 loop c[i] := gen_random_uuid(); end loop; for i in 1..4 loop f[i] := gen_random_uuid(); end loop;
  set local session_replication_role = replica;
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, container_type, container_qty, workflow_status) values
    (im, k, 'TLAST-1', 'nvocc', 'Import', 'JEBEL ALI', 'NHAVA SHEVA', current_date - 9, '20GP', 13, 'Booked'), (ex, k, 'TLAST-2', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', current_date - 9, '20GP', 13, 'Booked');
  insert into containers (id, tenant_id, container_no, size, container_type, fleet_status, current_port, port) select c[x], k, 'TESU00001' || lpad(x::text, 2, '0'), '20', '20GP', st[x], 'NHAVA SHEVA', 'NHAVA SHEVA' from generate_series(1, 13) x;
  set local session_replication_role = origin;

  -- (a) attach to an import, allocate to an export and a move that is not possible: every status, no mark of the ERP in the words
  perform pg_temp.be(chi);
  perform pg_temp.eq('attach a container that is with the consignee', pg_temp.said(format('select kl_attach_import_box(%L, %L)', im, 'TESU0000107')), 'TESU0000107 is with the consignee. Only a container that is on board can be attached to an import.');
  for i in 1..13 loop
    r := pg_temp.said(format('select kl_attach_import_box(%L, %L)', im, 'TESU00001' || lpad(i::text, 2, '0')));
    if st[i] in ('on_vessel', 'in_transshipment') then perform pg_temp.eq('attach ' || st[i], r, 'done'); continue; end if;
    if r !~ 'Only a container that is on board' or r ~ '_' then raise exception 'attach %: %', st[i], r; end if;
    if st[i] <> 'available' then r := pg_temp.said(format('select kl_allocate_box(%L, %L)', ex, 'TESU00001' || lpad(i::text, 2, '0'))); if r !~ 'is not available, it is ' or r ~ '_' then raise exception 'allocate %: %', st[i], r; end if; end if;
    n := n + 1;
  end loop;
  perform pg_temp.eq('statuses tried', n::text, '11');
  perform set_config('role', 'postgres', true);
  perform pg_temp.eq('a move that cannot be', pg_temp.said(format('insert into container_events (container_id, event, event_at) values (%L, ''load'', now())', c[1])), 'TESU0000101 is free at a depot, so the move "loaded on the ship" cannot be recorded now.');
  if exists (select 1 from container_status_transitions t where _kl_move_words(t.event::text) = 'this move') or exists (select 1 from unnest(st) s where _kl_box_words(s) ~ 'no first move') then raise exception 'a status or a move has no words'; end if;

  -- (c) closed without an invoice, with a proforma only, with its Tax Invoice, and open; Kinetic freight, then NVOCC
  set local session_replication_role = replica;
  insert into ff_shipments (id, tenant_id, ref, booking_type, mode, customer_name, workflow_status, lc_v3, pol_etd, pod_eta, closed_at, lc_closed) select f[x], k, 'TLASTF-' || x, 'Export', 'Sea FCL', 'Sample Exports', 'Booked', true, now() - interval '40 days', now() - interval '20 days', case when x < 4 then now() - interval '2 days' end, x < 4 from generate_series(1, 4) x;
  insert into invoices (id, tenant_id, ff_shipment_id, type, doc_kind, invoice_no, erp_ref, series, invoice_date, total_inr, grand_total, subtotal, currency, status, made_in_erp, bill_type, party_name)
    values (gen_random_uuid(), k, f[2], 'AR', 'Proforma', 'TLAST-PF', 'TLAST-PF', 'TEST', current_date, 100, 100, 100, 'INR', 'Approved', true, 'freight', 'Sample Exports'), (gen_random_uuid(), k, f[3], 'AR', 'Tax Invoice', 'TLAST-TI', 'TLAST-TI', 'TEST', current_date, 100, 100, 100, 'INR', 'Paid', true, 'freight', 'Sample Exports');
  insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod, booking_date, etd, eta, freight_terms, container_type, container_qty, workflow_status) values (nv, k, 'TLAST-3', 'nvocc', 'Export', 'NHAVA SHEVA', 'JEBEL ALI', current_date - 50, now() - interval '40 days', now() - interval '30 days', 'Prepaid', '20GP', 1, 'Booked');
  insert into booking_milestones (tenant_id, booking_id, key, completed_at) values (k, nv, 'lc_close', now());
  set local session_replication_role = origin;
  foreach r in array array[sid, sud]::text[] loop
    perform pg_temp.be(r::uuid);
    for i in 1..4 loop
      select to_jsonb(u) into j from rks_unbilled() u where u.booking_id = f[i]; g := rks_booking_glance(f[i]) -> 'to_invoice';
      perform pg_temp.eq('freight ' || i || ' on the list of Accounts', (j is not null)::text, (i <> 3)::text);
      perform pg_temp.eq('freight ' || i || ' on its page', g::text, case when i < 3 then jsonb_build_object('part', j ->> 'missing_part', 'proforma', i = 2, 'proforma_parts', case when i = 2 then '["freight"]'::jsonb else '[]'::jsonb end)::text end);
    end loop;
    select to_jsonb(u) into j from rks_unbilled() u where u.booking_id = nv; g := kl_booking_glance(nv);
    perform pg_temp.eq('NVOCC closed', g ->> 'closed', 'true'); perform pg_temp.eq('NVOCC page and list', g -> 'to_invoice' ->> 'part', j ->> 'missing_part'); perform pg_temp.eq('NVOCC list', j ->> 'missing_part', 'both');
  end loop;
  -- RKS keeps its answer
  perform pg_temp.be(sid, rks);
  if exists (select 1 from ff_shipments s where s.tenant_id = rks and s.closed_at is not null and rks_booking_glance(s.id) ? 'to_invoice') then raise exception 'RKS got the new field'; end if;

  -- the doors: what 3720 to 3751 made is closed to a visitor, and the inner parts to everybody who signs in
  perform set_config('role', 'postgres', true);
  select string_agg(p.oid::regprocedure::text, ', ') into r from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname ~ '^_?kl_(bl_(sign|screen|approval|round|send|may|stamp)|si_)' or p.proname in ('_kl_approval_link', '_kl_box_words', '_kl_move_words', '_kl_to_invoice'))
     and (has_function_privilege('anon', p.oid, 'execute') or p.proname ~ '^_' and has_function_privilege('authenticated', p.oid, 'execute'));
  if r is not null then raise exception 'open to more than it should be: %', r; end if;
  select string_agg(t, ', ') into r from unnest(array['kl_bl_rounds', 'kl_bl_remarks', 'kl_si_for', 'kl_si_reads', 'kl_si_marks']) t, unnest(array['anon', 'authenticated']) w where has_table_privilege(w, 'public.' || t, 'select, insert, update, delete');
  if r is not null then raise exception 'tables that can be read directly: %', r; end if;
  raise notice 'ok last join';
end $$;
rollback;
