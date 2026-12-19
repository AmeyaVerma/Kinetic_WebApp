-- 1530 proof: run as one query (begin ... rollback). Paste 1530_docs_missing_before_tax_invoice.sql where marked.
begin;
-- @@MIGRATION@@
create temp table proof(n int, what text, ok boolean, detail text);
do $p$
declare v_admin uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2'; v_staff uuid := '0137b53c-1264-43df-82ca-938a564fc977';
  v_ff uuid := 'da267a5e-88f2-48e6-a7de-ed1c517207a5'; v_inv uuid := '33e28ad5-20da-45c3-80e0-ea2e0beedabe';
  v_inv2 uuid := '3ddc8e68-59e2-4397-b7e4-5a53e095ff3e'; v_party uuid; j jsonb; n int; e text; t uuid; other_ff uuid;
begin
  select party_id, tenant_id into v_party, t from invoices where id = v_inv;
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  insert into proof values (0, 'tenant is RKS', public.auth_tenant_id() = t, public.auth_tenant_id()::text);
  j := public.ff_docs_missing(v_ff, v_party);
  insert into proof values (1, 'import booking: missing list read', j is not null and jsonb_array_length(j -> 'missing') > 0, j::text);
  insert into proof values (2, 'default import list', public.docs_required_get() -> 'import' = '["MBL","HBL","IGM_NO","CAN"]'::jsonb, (public.docs_required_get() -> 'import')::text);
  select count(*) into n from public.invoice_docs_missing_many(array[v_inv, v_inv2]);
  insert into proof values (3, 'list reader: both proformas', n = 2, n::text);
  begin perform public.create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
  insert into proof values (4, 'tax invoice refused with Missing list', e like 'Missing: %', e);
  perform public.docs_required_set('Import', '{}');
  insert into proof values (5, 'admin empties the import list', public.docs_required_get() -> 'import' = '[]'::jsonb and not (public.docs_required_get() ->> 'import_default')::boolean, (public.docs_required_get())::text);
  j := public.ff_docs_missing(v_ff, v_party);
  insert into proof values (6, 'nothing missing now (KYC switch off = note only)', jsonb_array_length(j -> 'missing') = 0, j::text);
  update company_settings set kyc_block_on = true, kyc_block_since = now() where tenant_id = t;
  j := public.ff_docs_missing(v_ff, v_party);
  insert into proof values (7, 'KYC switch on: KYC joins the missing list', (j ->> 'kyc') is not null and (j -> 'missing') ? (j ->> 'kyc'), j::text);
  begin perform public.create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
  insert into proof values (8, 'one message names KYC', e like 'Missing: KYC%', e);
  update company_settings set kyc_block_on = false, kyc_block_since = null where tenant_id = t;
  begin perform public.create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
  insert into proof values (9, 'clear: proforma becomes the Tax Invoice (or another older rule speaks, not 1530)', e = 'created' or e not like 'Missing:%', e || ' / ' || coalesce((select doc_kind from invoices where id = v_inv), '?'));
  begin perform public.docs_required_set('Export', array['IGM_NO']); e := 'saved'; exception when others then e := sqlerrm; end;
  insert into proof values (10, 'IGM no. refused on Export', e like '%cannot be asked%', e);
  perform public.docs_required_set('Export', array['MBL', 'SI', 'BOOKING_COPY']);
  insert into proof values (11, 'saved list keeps the screen order', public.docs_required_get() -> 'export' = '["BOOKING_COPY","SI","MBL"]'::jsonb, (public.docs_required_get() -> 'export')::text);
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  begin perform public.docs_required_set('Import', '{}'); e := 'saved'; exception when others then e := sqlerrm; end;
  insert into proof values (12, 'staff cannot change the list', e like 'Only an Admin%', e);
  insert into proof values (13, 'staff reads the check', public.ff_docs_missing(v_ff) is not null, '');
  select s.id into other_ff from ff_shipments s where s.tenant_id <> t limit 1;
  insert into proof values (14, 'another company''s booking reads nothing', other_ff is null or public.ff_docs_missing(other_ff) is null, coalesce(other_ff::text, 'none'));
  perform set_config('request.jwt.claims', '', true);
  insert into proof values (15, 'signed out reads nothing', public.ff_docs_missing(v_ff) is null, '');
end $p$;
select * from proof order by n;
rollback;
