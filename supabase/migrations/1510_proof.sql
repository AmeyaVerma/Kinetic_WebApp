-- 1510 proof. Run after the migration. Everything happens inside one block that ends by raising its results, so every change
-- (switch, override, test rows) is rolled back. The message lists each check with PASS or FAIL.
do $$
declare
  v_t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';                -- RKS
  v_admin uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';            -- Siddharth (Admin)
  v_staff uuid := '0137b53c-1264-43df-82ca-938a564fc977';            -- Chitra (staff)
  b record; out text := ''; ok boolean; e text; g jsonb; v_ov uuid; n int;
begin
  select s.id, s.booking_party_id into b from public.ff_shipments s cross join lateral public.party_kyc_row(s.booking_party_id) k
   where s.tenant_id = v_t and s.deleted_at is null and s.closed_at is null and k.status = 'None' order by s.created_at desc limit 1;

  -- 0. structure
  out := out || format(E'\n%s switch column, default off', case when (select count(*) from public.company_settings where kyc_block_on) = 0 then 'PASS' else 'FAIL' end);
  out := out || format(E'\n%s overrides table has RLS and no grants', case when (select relrowsecurity from pg_class where oid = 'public.kyc_overrides'::regclass)
                        and not has_table_privilege('authenticated', 'public.kyc_overrides', 'select') then 'PASS' else 'FAIL' end);
  out := out || format(E'\n%s three triggers', case when (select count(*) from pg_trigger where tgname in ('ab_guard_kyc_booking','ab_guard_kyc_invoice','ab_guard_kyc_doc')) = 3 then 'PASS' else 'FAIL' end);

  -- 1. switch OFF: nothing blocked, nothing shown
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  g := public.ff_kyc_gate(b.id);
  out := out || format(E'\n%s switch off: booking not blocked, no banner (%s)', case when not (g->>'blocked')::boolean and not (g->>'banner')::boolean then 'PASS' else 'FAIL' end, g);

  -- 2. staff cannot turn it on or grant an override
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  begin perform public.kyc_block_set(true); e := 'none'; exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s staff cannot switch on (%s)', case when e like 'Only an Admin%' then 'PASS' else 'FAIL' end, e);
  begin perform public.kyc_override_grant(b.booking_party_id, 'test reason'); e := 'none'; exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s staff cannot grant an override (%s)', case when e like 'Only an Admin%' then 'PASS' else 'FAIL' end, e);

  -- 3. Admin turns it on: the existing booking keeps running (banner, not blocked)
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  g := public.kyc_block_set(true);
  out := out || format(E'\n%s Admin switches on (%s)', case when (g->>'on')::boolean and g->>'since' is not null then 'PASS' else 'FAIL' end, g);
  g := public.ff_kyc_gate(b.id);
  out := out || format(E'\n%s running booking: banner, not blocked', case when (g->>'banner')::boolean and not (g->>'blocked')::boolean then 'PASS' else 'FAIL' end);
  begin
    insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path, uploaded_by, uploaded_by_name)
    values (v_t, b.id, 'JOB_ORDER', 999, 'issued', 'Issued', 'proof.pdf', v_t || '/' || b.id || '/proof.pdf', v_admin, 'proof');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s running booking: document still issues (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);

  -- 4. a booking made after the switch (simulated: move the switch time back): documents and invoices blocked
  update public.company_settings set kyc_block_since = '2000-01-01' where tenant_id = v_t;
  g := public.ff_kyc_gate(b.id);
  out := out || format(E'\n%s new booking: blocked, reason given (%s)', case when (g->>'blocked')::boolean and jsonb_array_length(g->'missing') > 0 then 'PASS' else 'FAIL' end, g->'missing');
  begin
    insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path, uploaded_by, uploaded_by_name)
    values (v_t, b.id, 'JOB_ORDER', 998, 'issued', 'Issued', 'proof.pdf', v_t || '/' || b.id || '/proof2.pdf', v_admin, 'proof');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s document refused (%s)', case when e like 'Issuing this document is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path, uploaded_by, uploaded_by_name)
    values (v_t, b.id, 'MBL', 997, 'upload', 'Uploaded', 'proof.pdf', v_t || '/' || b.id || '/proof3.pdf', v_admin, 'proof');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s upload (line MBL) not blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  -- the invoice trigger's own check (other invoice guards run first, so call the same check it calls)
  begin perform public.kyc_block_raise(b.booking_party_id, 'The proforma'); e := 'none'; exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s proforma refused with the reason (%s)', case when e like 'The proforma is blocked: KYC None%Missing:%' then 'PASS' else 'FAIL' end, e);
  begin
    update public.ff_shipments set booking_party_id = (select id from public.parties where tenant_id = v_t and id <> b.booking_party_id
      and 'Customer' = any(roles) and party_type is distinct from 'Overseas' limit 1) where id = b.id;
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s customer change refused (%s)', case when e like '%KYC%' or e like '%cannot%' or e like '%locked%' then 'PASS' else 'FAIL' end, e);

  -- 5. Admin allows the party for 30 days: not blocked, banner, on the list; ends early
  v_ov := public.kyc_override_grant(b.booking_party_id, 'Papers promised by Monday');
  g := public.ff_kyc_gate(b.id);
  out := out || format(E'\n%s override: not blocked, banner shows until (%s)', case when not (g->>'blocked')::boolean and (g->>'banner')::boolean
                       and (g->>'overrideUntil')::timestamptz between now() + interval '29 days' and now() + interval '31 days' then 'PASS' else 'FAIL' end, g->>'overrideUntil');
  select count(*) into n from public.kyc_overrides_list() where active;
  out := out || format(E'\n%s override list shows it (%s live)', case when n = 1 then 'PASS' else 'FAIL' end, n);
  begin
    insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path, uploaded_by, uploaded_by_name)
    values (v_t, b.id, 'JOB_ORDER', 996, 'issued', 'Issued', 'proof.pdf', v_t || '/' || b.id || '/proof4.pdf', v_admin, 'proof');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s document issues under the override (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  -- expiry: push the end date into the past, the block is back by itself
  update public.kyc_overrides set expires_at = now() - interval '1 minute' where id = v_ov;
  g := public.ff_kyc_gate(b.id);
  out := out || format(E'\n%s override expired: blocked again', case when (g->>'blocked')::boolean then 'PASS' else 'FAIL' end);
  update public.kyc_overrides set expires_at = now() + interval '30 days' where id = v_ov;
  perform public.kyc_override_end(v_ov);
  g := public.ff_kyc_gate(b.id);
  out := out || format(E'\n%s ended early: blocked again', case when (g->>'blocked')::boolean then 'PASS' else 'FAIL' end);

  -- 6. another company's booking is not readable
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  out := out || format(E'\n%s staff reads the gate for its own company', case when public.ff_kyc_gate(b.id) is not null then 'PASS' else 'FAIL' end);
  out := out || format(E'\n%s another company''s booking returns nothing', case when public.ff_kyc_gate((select id from public.ff_shipments where tenant_id <> v_t limit 1)) is null then 'PASS' else 'FAIL' end);
  out := out || format(E'\n%s staff cannot read the override list', case when (select count(*) from public.kyc_overrides_list()) = 0 then 'PASS' else 'FAIL' end);

  raise exception 'PROOF (rolled back):%', out;
end $$;
