-- 1521 proof: run as ONE script with 1521_tds_letter_portal_and_pref.sql pasted where marked; it ends by raising its result, so nothing is kept.
begin;
-- >>> 1521_tds_letter_portal_and_pref.sql goes here <<<
create temp table pr (n serial, check_name text, ok boolean, detail text) on commit drop;
select set_config('request.jwt.claims', json_build_object('sub', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'role', 'authenticated')::text, true);
update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
do $$
declare v_inv uuid := '3ddc8e68-59e2-4397-b7e4-5a53e095ff3e'; v_ff uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_p text := '1aca8f16-a17c-4a99-96a9-a67302d0a430/receipts/tds-letters/';
begin
  select ff_shipment_id into v_ff from public.invoices where id = v_inv;
  perform public.record_receipt(v_inv, v_today, 11600, 'Bank transfer', 'UTR-PROOF-1521', 0, null, null, null, null);
  insert into storage.objects (bucket_id, name) values ('ff-doc-files', v_p || v_ff || '/proof.pdf');
  perform public.add_tds_letter(v_ff, v_p || v_ff || '/proof.pdf', 'proof.pdf', 1000, 'application/pdf');
  perform public.create_tax_invoice(v_inv);
  update public.ff_doc_files set deleted_at = now() where ff_shipment_id = v_ff and slot = 'TDS_LETTER';
  begin
    perform public.publish_invoice(v_inv);
    insert into pr (check_name, ok, detail) values ('publish refused while the letter is missing', false, 'published');
  exception when others then insert into pr (check_name, ok, detail) values ('publish refused while the letter is missing', sqlerrm like 'Waiting for TDS letter%', sqlerrm);
  end;
  update public.ff_doc_files set deleted_at = null where ff_shipment_id = v_ff and slot = 'TDS_LETTER';
  begin
    perform public.publish_invoice(v_inv);
    insert into pr (check_name, ok, detail) values ('publish allowed once the letter is in', true, null);
  exception when others then insert into pr (check_name, ok, detail) values ('publish allowed once the letter is in', sqlerrm not like 'Waiting for TDS letter%', 'other rule: ' || sqlerrm);
  end;
  insert into pr (check_name, ok, detail) values ('RKS portal list filters held Tax Invoices', position('_tds_letter_pending' in pg_get_functiondef('public.rks_portal_invoices()'::regprocedure)) > 0, null);
  insert into pr (check_name, ok, detail) values ('Kinetic portal list filters held Tax Invoices', position('_tds_letter_pending' in pg_get_functiondef('public.kl_customer_invoices(uuid)'::regprocedure)) > 0, null);
  perform public.set_notification_pref('tds_form16a', false, false);
  insert into pr (check_name, ok, detail) values ('Form 16A reminder can be switched off', exists (select 1 from public.notification_prefs where user_id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2' and type = 'tds_form16a' and not enabled), null);
  perform public.set_notification_pref('quote_expiring', true, false);
  insert into pr (check_name, ok, detail) values ('other types still accepted', true, null);
  insert into pr (check_name, ok, detail) values ('portal lists still run', (select count(*) >= 0 from public.rks_portal_invoices()), null);
end $$;
do $$ begin
  raise exception 'PROOF 1521: % of % ok || %', (select count(*) filter (where ok) from pr), (select count(*) from pr),
    (select string_agg(n || '. ' || case when ok then 'ok ' else 'FAIL ' end || check_name || coalesce(' [' || left(detail, 160) || ']', ''), ' || ' order by n) from pr);
end $$;
rollback;
