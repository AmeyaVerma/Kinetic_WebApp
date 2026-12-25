-- 1550 proof, run on live inside one block that ends with an exception, so nothing it does is kept (19 Dec 2026).
-- Paste 1550_no_dues_certificates.sql where the marker line (two dashes, @@1550@@) is, run, and read the exception text: every line should end "ok".
-- Users: Siddharth (RKS Admin), Sudarshan (RKS staff with the receipts box, so 1550 gives him both no-dues boxes),
-- Chitra (RKS staff, no Finance box), Rohit (Admin, open company Kinetic).
do $proof$
declare
  rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';
  sidd uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
  sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  chitra uuid := '0137b53c-1264-43df-82ca-938a564fc977';
  rohit uuid := '2aee237f-6dc4-4a4a-8fc6-4d77839cd579';
  jayesh uuid := '2ce4df03-14de-4fc5-aa50-621effcf4330';
  shayna uuid := '674fc662-751a-45ec-b89f-e27b62db7c2a';
  nitco uuid := '3a50ed25-951d-4c85-b3e6-6458e7178552';
  out text := E'\n';
  n int; t text; ok boolean; e text;
begin
-- @@1550@@

  -- test data (rolled back): two vendor bills this year (one typed as a party's name, one unknown name), one in March 2026
  insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_name, bill_no, bill_date, amount, amount_inr, currency, status)
  select rks, (select f.id from public.ff_shipments f where f.tenant_id = rks order by f.created_at limit 1), v.*
    from (values ('M/s Nitco Ltd.', 'PROOF-1', date '2026-06-01', 100, 100, 'INR', 'Entered'),
                 ('Zeta Proof Transport', 'PROOF-2', date '2026-07-01', 100, 100, 'INR', 'Entered'),
                 ('Zeta Proof Transport', 'PROOF-3', date '2026-03-10', 100, 100, 'INR', 'Entered'),
                 ('Rejected Proof Vendor', 'PROOF-4', date '2026-07-01', 100, 100, 'INR', 'Rejected')) v;
  insert into storage.objects (bucket_id, name, owner) values ('no-dues-files', rks || '/2627/proof.pdf', sidd);

  -- as Siddharth (Admin)
  perform set_config('request.jwt.claims', json_build_object('sub', sidd, 'role', 'authenticated')::text, true);
  select count(*) into n from public.no_dues_list('2627');
  out := out || 'admin list 2627 rows=' || n || ' (2 customers with tax invoices + Nitco + Zeta) ' || case when n = 4 then 'ok' else 'FAIL' end || E'\n';
  select string_agg(party_key || '=' || side, ', ' order by party_key) into t from public.no_dues_list('2627');
  out := out || '  ' || t || E'\n';
  out := out || 'Nitco matched by name as a vendor party ' || case when exists (select 1 from public.no_dues_list('2627') where party_key = 'party:' || nitco and side = 'Vendor') then 'ok' else 'FAIL' end || E'\n';
  out := out || 'rejected bill left out ' || case when not exists (select 1 from public.no_dues_list('2627') where party_name ilike 'Rejected Proof%') then 'ok' else 'FAIL' end || E'\n';
  out := out || 'proformas left out (Abhayraj) ' || case when not exists (select 1 from public.no_dues_list('2627') where party_name ilike 'ABHAYRAJ%') then 'ok' else 'FAIL' end || E'\n';
  select string_agg(fy_code || ':' || parties || '/' || not_asked, ', ') into t from public.no_dues_years();
  out := out || 'years ' || t || ' ' || case when t like '2627:4/4%2526:1/1%' then 'ok' else 'FAIL' end || E'\n';

  n := public.no_dues_mark('2627', array['party:' || jayesh], 'asked', date '2026-12-01', null, null, 'proof');
  select status || ' by ' || asked_by_name || ' days ' || days_waiting || ' chase ' || chase into t from public.no_dues_list('2627') where party_key = 'party:' || jayesh;
  out := out || 'asked: ' || t || ' ' || case when t = 'Asked on mail by Siddharth Singh days ' || ((now() at time zone 'Asia/Kolkata')::date - date '2026-12-01') || ' chase true' then 'ok' else 'FAIL' end || E'\n';
  out := out || 'bell chase row ' || case when exists (select 1 from public.rks_alerts() a where a.kind = 'no_dues_chase' and a.title like '%JAYESH%') then 'ok' else 'FAIL' end || E'\n';
  n := public.no_dues_mark('2627', array['name:zetaprooftransport'], 'asked', null);
  out := out || 'asked today: no chase yet ' || case when exists (select 1 from public.no_dues_list('2627') where party_key = 'name:zetaprooftransport' and status = 'Asked on mail' and not chase) then 'ok' else 'FAIL' end || E'\n';

  begin perform public.no_dues_mark('2627', array['party:' || shayna], 'received', null); e := 'no error';
  exception when others then e := sqlerrm; end;
  out := out || 'received without a file refused (' || e || ') ' || case when e like 'Upload%' then 'ok' else 'FAIL' end || E'\n';
  begin perform public.no_dues_mark('2627', array['party:' || shayna], 'received', null, rks || '/2627/missing.pdf'); e := 'no error';
  exception when others then e := sqlerrm; end;
  out := out || 'received with a file not uploaded refused ' || case when e like 'That file%' then 'ok' else 'FAIL' end || E'\n';
  begin perform public.no_dues_mark('2627', array['party:' || shayna], 'asked', current_date + 3); e := 'no error';
  exception when others then e := sqlerrm; end;
  out := out || 'future date refused ' || case when e like '%future%' then 'ok' else 'FAIL' end || E'\n';
  n := public.no_dues_mark('2627', array['party:' || shayna], 'received', null, rks || '/2627/proof.pdf', 'proof.pdf');
  out := out || 'received with the file ' || case when exists (select 1 from public.no_dues_list('2627') where party_key = 'party:' || shayna and status = 'Received' and file_name = 'proof.pdf') then 'ok' else 'FAIL' end || E'\n';
  select string_agg(fy_code || ':' || status, ',') into t from public.no_dues_for_party(shayna);
  out := out || 'party page Shayna ' || coalesce(t, '-') || ' ' || case when t = '2627:Received' then 'ok' else 'FAIL' end || E'\n';
  select string_agg(fy_code || ':' || status, ',') into t from public.no_dues_for_party(nitco);
  out := out || 'party page Nitco ' || coalesce(t, '-') || ' ' || case when t = '2627:Not asked' then 'ok' else 'FAIL' end || E'\n';
  select fy_code || ' ' || not_asked || '/' || parties into t from public.no_dues_banner();
  out := out || 'banner (year ended 31 Mar 2026) ' || coalesce(t, '-') || ' ' || case when t = '2526 1/1' then 'ok' else 'FAIL' end || E'\n';
  begin perform public.no_dues_mark('2627', array['party:00000000-0000-0000-0000-000000000000'], 'asked'); e := 'no error';
  exception when others then e := sqlerrm; end;
  out := out || 'party not on the list refused ' || case when e like 'None of those%' then 'ok' else 'FAIL' end || E'\n';

  -- as Sudarshan (Accounts: seeded boxes)
  perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
  out := out || 'Sudarshan has both boxes ' || case when public.no_dues_can_use() then 'ok' else 'FAIL' end || E'\n';
  n := public.no_dues_mark('2526', array['name:zetaprooftransport'], 'asked', null);
  out := out || 'Sudarshan marks asked; banner gone ' || case when not exists (select 1 from public.no_dues_banner()) then 'ok' else 'FAIL' end || E'\n';
  n := public.no_dues_mark('2526', array['name:zetaprooftransport'], 'reset');
  out := out || 'reset back to Not asked ' || case when exists (select 1 from public.no_dues_list('2526') where status = 'Not asked') then 'ok' else 'FAIL' end || E'\n';
  execute 'set local role authenticated';
  select count(*) into n from public.no_dues_certificates;
  out := out || 'Sudarshan reads the table (RLS) rows=' || n || ' ' || case when n = 3 then 'ok' else 'FAIL' end || E'\n';
  execute 'reset role';

  -- as Chitra (no Finance box)
  perform set_config('request.jwt.claims', json_build_object('sub', chitra, 'role', 'authenticated')::text, true);
  select count(*) into n from public.no_dues_list('2627');
  out := out || 'Chitra sees no list ' || case when n = 0 and not exists (select 1 from public.no_dues_banner()) then 'ok' else 'FAIL' end || E'\n';
  begin perform public.no_dues_mark('2627', array['party:' || jayesh], 'reset'); e := 'no error';
  exception when others then e := sqlerrm; end;
  out := out || 'Chitra cannot mark ' || case when e like 'Only Admin%' then 'ok' else 'FAIL' end || E'\n';
  out := out || 'Chitra gets no chase in the bell ' || case when not exists (select 1 from public.rks_alerts() a where a.kind = 'no_dues_chase') then 'ok' else 'FAIL' end || E'\n';
  execute 'set local role authenticated';
  select count(*) into n from public.no_dues_certificates;
  out := out || 'Chitra reads no rows (RLS) ' || case when n = 0 then 'ok' else 'FAIL' end || E'\n';
  execute 'reset role';

  -- as Rohit (Admin, Kinetic open): nothing of RKS
  perform set_config('request.jwt.claims', json_build_object('sub', rohit, 'role', 'authenticated')::text, true);
  select count(*) into n from public.no_dues_list('2627') where party_key in ('party:' || jayesh, 'party:' || shayna);
  out := out || 'Kinetic Admin sees no RKS party ' || case when n = 0 then 'ok' else 'FAIL' end || E'\n';
  execute 'set local role authenticated';
  select count(*) into n from public.no_dues_certificates;
  out := out || 'Kinetic Admin reads no RKS rows ' || case when n = 0 then 'ok' else 'FAIL' end || E'\n';
  execute 'reset role';

  raise exception 'PROOF (rolled back)%', out;
end $proof$;
