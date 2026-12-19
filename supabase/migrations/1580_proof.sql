-- 1580 proof: run as ONE script with 1580_approved_by_system_line.sql pasted where marked; it ends by raising its result, so nothing is kept.
-- Booking RKSF2627000030 (SI v1, SI v2, HBL draft v1), Tax Invoice RKS2627056 (from proforma PF2627-0007).
begin;
-- >>> 1580_approved_by_system_line.sql goes here <<<
create temp table pr (n serial, check_name text, ok boolean, detail text) on commit drop;
select set_config('request.jwt.claims', json_build_object('sub', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'role', 'authenticated')::text, true);
update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
do $$
declare v_hbl uuid := 'c88bf666-5e0a-4523-b9cf-f16f7afb0bf7'; v_si1 uuid := '961bd31b-b2ed-4786-9ef4-191e1ef9198e'; v_si2 uuid := '5526434a-ed9f-4930-b74d-e458d3d1fc6e';
  v_inv uuid := '723a6655-c7a3-4dd6-ae3d-18cc68b6096c'; r jsonb; v_body text; v_other uuid;
begin
  -- the check against the older SI no longer counts
  perform public.record_doc_check(v_hbl, 'hbl_draft_vs_si', array[v_si1], true, '[]'::jsonb);
  r := public.system_check_line('ff_doc_files', v_hbl);
  insert into pr (check_name, ok, detail) values ('older SI: no line, says check again', r->>'line' is null and r->>'failed' like 'A newer SI%', r::text);
  -- a failed check: no line, the mismatch is named
  perform public.record_doc_check(v_hbl, 'hbl_draft_vs_si', array[v_si2], false, '["Consignee","Gross weight"]'::jsonb);
  r := public.system_check_line('ff_doc_files', v_hbl);
  insert into pr (check_name, ok, detail) values ('mismatch: no line, mismatch named', r->>'line' is null and r->>'failed' like '%Consignee, Gross weight%', r::text);
  -- unreadable file: no line
  perform public.record_doc_check(v_hbl, 'hbl_draft_vs_si', array[v_si2], false, '[]'::jsonb);
  r := public.system_check_line('ff_doc_files', v_hbl);
  insert into pr (check_name, ok, detail) values ('unreadable: no line', r->>'line' is null and r->>'failed' like '%checked by eye%', r::text);
  -- passed against the newest SI: the line
  perform public.record_doc_check(v_hbl, 'hbl_draft_vs_si', array[v_si2], true, '[]'::jsonb);
  r := public.system_check_line('ff_doc_files', v_hbl);
  insert into pr (check_name, ok, detail) values ('passed: line', r->>'line' = 'Approved by system: HBL draft checked against the SI.', r::text);
  insert into pr (check_name, ok, detail) values ('one row per draft', (select count(*) from public.doc_system_checks where doc_file_id = v_hbl) = 1, null);
  -- an SI from another booking is refused
  select id into v_other from public.ff_doc_files where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and slot = 'SI' and ff_shipment_id <> 'ef59f918-92fa-460a-8a4d-334c99dbcafb' and deleted_at is null limit 1;
  begin
    perform public.record_doc_check(v_hbl, 'hbl_draft_vs_si', array[v_other], true, '[]'::jsonb);
    insert into pr (check_name, ok, detail) values ('SI from another booking refused', v_other is null, 'accepted');
  exception when others then insert into pr (check_name, ok, detail) values ('SI from another booking refused', sqlerrm like 'That SI is not on this booking%', sqlerrm);
  end;
  -- the customer mail carries the line when the check passed
  insert into public.portal_accounts (user_id, tenant_id, kind, party_id, is_test) values ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'customer', '3efbe0fe-704d-442a-a165-d265059eb3a4', true);
  update public.ff_hbl_draft_reviews set status = 'Withdrawn', withdrawn_at = now() where doc_file_id = v_hbl and status = 'Waiting';
  perform public.rks_send_hbl_draft_to_portal(v_hbl);
  select body into v_body from public.notification_outbox where event_type = 'hbl_draft_sent' and recipient_user = '594349ec-eea9-40e1-82c9-3cf75ec36ac2' order by created_at desc limit 1;
  insert into pr (check_name, ok, detail) values ('mail after passed check ends with the line', v_body like '%RKS Global Logistics' || E'\n\n' || 'Approved by system: HBL draft checked against the SI.', right(v_body, 90));
  -- and not when it failed
  perform public.record_doc_check(v_hbl, 'hbl_draft_vs_si', array[v_si2], false, '["Consignee"]'::jsonb);
  update public.ff_hbl_draft_reviews set status = 'Withdrawn', withdrawn_at = now() where doc_file_id = v_hbl and status = 'Waiting';
  delete from public.notification_outbox where event_type = 'hbl_draft_sent' and recipient_user = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
  perform public.rks_send_hbl_draft_to_portal(v_hbl);
  select body into v_body from public.notification_outbox where event_type = 'hbl_draft_sent' and recipient_user = '594349ec-eea9-40e1-82c9-3cf75ec36ac2' order by created_at desc limit 1;
  insert into pr (check_name, ok, detail) values ('mail after failed check has no line, rest unchanged', v_body like '%RKS Global Logistics' and v_body not like '%Approved by system%', right(v_body, 60));
  -- Tax Invoice made from a proforma
  r := public.system_check_line('invoices', v_inv);
  insert into pr (check_name, ok, detail) values ('tax invoice: line names the proforma', r->>'line' like 'Approved by system: checked against proforma PF2627-0007%', r::text);
  r := public.system_check_line('invoices', (select id from public.invoices where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and doc_kind = 'Proforma' limit 1));
  insert into pr (check_name, ok, detail) values ('proforma: no line, no warning', r->>'line' is null and r->>'failed' is null, r::text);
  r := public.system_check_line('ff_shipments', 'ef59f918-92fa-460a-8a4d-334c99dbcafb');
  insert into pr (check_name, ok, detail) values ('plain mail (booking): no line', r->>'line' is null and r->>'failed' is null, r::text);
  insert into pr (check_name, ok, detail) values ('staff cannot write checks directly', not has_table_privilege('authenticated', 'public.doc_system_checks', 'INSERT') and not has_table_privilege('authenticated', 'public.doc_system_checks', 'UPDATE'), null);
end $$;
-- Kinetic: no line (RKS only)
update public.profiles set active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
do $$ declare r jsonb; begin
  r := public.system_check_line('invoices', (select id from public.invoices where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and doc_kind = 'Tax Invoice' limit 1));
  insert into pr (check_name, ok, detail) values ('Kinetic: no line', r->>'line' is null, r::text || ' tenant ' || coalesce(public.auth_tenant_id()::text, 'null'));
end $$;
do $$ begin
  raise exception 'PROOF 1580: % of % ok || %', (select count(*) filter (where ok) from pr), (select count(*) from pr),
    (select string_agg(n || '. ' || case when ok then 'ok ' else 'FAIL ' end || check_name || coalesce(' [' || left(detail, 160) || ']', ''), ' || ' order by n) from pr);
end $$;
rollback;
