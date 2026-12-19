-- 1730 proof. Run after the migration (or, before applying, as: begin; <1730_kl_kyc_block_nvocc.sql>; <this file>). Everything
-- happens inside one block that ends by raising its results, so every change (Kinetic's switch turned on, override, test rows, and
-- the migration itself when run in the same transaction) is rolled back. Test rows carry their own booking and BL numbers so no
-- number is drawn from a series. The message lists each check with PASS or FAIL.
do $$
declare
  v_kl uuid := '346b813c-572d-487a-ba55-e800f04753fd';               -- Kinetic Line
  v_rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';              -- RKS
  v_fx uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';               -- Fedrex
  v_admin uuid := 'e3884cda-ec1d-4e51-81f1-42579d537cb2';            -- Kinetic Admin (open company: Kinetic)
  v_staff uuid := 'dc205bc0-d8e9-45f5-877f-458a85249679';            -- Kinetic staff (open company: Kinetic)
  v_other uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';            -- Admin whose open company is RKS
  b record; v_party uuid; v_party2 uuid; v_empty uuid; out text := ''; e text; g jsonb; v_ov uuid; n int; v_new uuid;
  v_rks_before boolean;
begin
  -- an Export NVOCC booking whose customer is a party with KYC None (Export so a CRO can be tried)
  select bk.id, bk.booking_party_id::uuid party into b from public.bookings bk
    cross join lateral public.party_kyc_row(bk.booking_party_id::uuid) k
   where bk.tenant_id = v_kl and bk.module = 'nvocc' and not bk.cancelled and bk.direction = 'Export'
     and bk.booking_party_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and k.status = 'None'
   order by bk.booking_ref desc limit 1;
  v_party := b.party;
  select bk.booking_party_id::uuid into v_party2 from public.bookings bk cross join lateral public.party_kyc_row(bk.booking_party_id::uuid) k
   where bk.tenant_id = v_kl and bk.booking_party_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and bk.booking_party_id::uuid <> v_party and k.status in ('None', 'Partial') limit 1;
  select bk.id into v_empty from public.bookings bk where bk.tenant_id = v_kl and coalesce(bk.booking_party_id, '') = '' limit 1;
  select coalesce(bool_or(kyc_block_on), false) into v_rks_before from public.company_settings where tenant_id = v_rks;
  out := out || format(E'\nbooking %s, customer %s (KYC None), second party %s, booking with no party id %s', b.id, v_party, v_party2, v_empty);

  -- 0. structure
  out := out || format(E'\n%s bookings.kyc_override_id added', case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bookings' and column_name = 'kyc_override_id') then 'PASS' else 'FAIL' end);
  out := out || format(E'\n%s four triggers (bookings, document_versions, cro_documents, bls)', case when (select count(*) from pg_trigger where tgname in ('ab_kl_guard_kyc_booking','ab_kl_guard_kyc_doc','ab_kl_guard_kyc_cro','ab_kl_guard_kyc_bl')) = 4 then 'PASS' else 'FAIL' end);
  out := out || format(E'\n%s Kinetic switch is off', case when not public.kyc_block_enforced(v_kl) then 'PASS' else 'FAIL' end);
  out := out || format(E'\n%s RKS and Fedrex never reach the NVOCC checks (kl_tenant false)', case when not public.kl_tenant(v_rks) and not public.kl_tenant(v_fx) and public.kl_tenant(v_kl) then 'PASS' else 'FAIL' end);
  out := out || format(E'\n%s staff cannot run the internal readers', case when not has_function_privilege('authenticated', 'public.kl_booking_kyc_running(uuid)', 'execute')
                        and not has_function_privilege('authenticated', 'public.kl_booking_kyc_party(uuid)', 'execute')
                        and has_function_privilege('authenticated', 'public.kl_booking_kyc_gate(uuid)', 'execute') then 'PASS' else 'FAIL' end);

  -- 1. switch OFF: nothing blocked, nothing shown
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  g := public.kl_booking_kyc_gate(b.id);
  out := out || format(E'\n%s switch off: gate not blocked, no banner (%s)', case when g is not null and not (g->>'blocked')::boolean and not (g->>'banner')::boolean then 'PASS' else 'FAIL' end, g);
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_kl, b.id, 'onboard', '', 990, '{}'::jsonb, 'proof.pdf', b.id || '/onboard/990_proof.pdf');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s switch off: document version saves (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  begin
    create temp table proof_bk on commit drop as select * from public.bookings where id = b.id;
    update proof_bk set id = gen_random_uuid(), booking_ref = 'PROOF1730A', hbl_no = null, created_at = now();
    insert into public.bookings select * from proof_bk returning id into v_new;
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s switch off: a new booking for this customer is not KYC-blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  if v_new is not null then delete from public.bookings where id = v_new; v_new := null; end if;

  -- 2. Admin turns Kinetic's switch on (inside this rolled-back run only): bookings made before it keep running
  g := public.kyc_block_set(true);
  out := out || format(E'\n%s Kinetic Admin switches on (%s)', case when (g->>'on')::boolean and public.kyc_block_enforced(v_kl) then 'PASS' else 'FAIL' end, g);
  out := out || format(E'\n%s RKS switch untouched', case when (select coalesce(bool_or(kyc_block_on), false) from public.company_settings where tenant_id = v_rks) = v_rks_before then 'PASS' else 'FAIL' end);
  g := public.kl_booking_kyc_gate(b.id);
  out := out || format(E'\n%s running booking: banner, not blocked', case when (g->>'banner')::boolean and (g->>'running')::boolean and not (g->>'blocked')::boolean then 'PASS' else 'FAIL' end);
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_kl, b.id, 'onboard', '', 991, '{}'::jsonb, 'proof.pdf', b.id || '/onboard/991_proof.pdf');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s running booking: document still issues (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);

  -- 3. a booking made after the switch (simulated: move the switch time back): documents, CRO, BL, invoices and new bookings blocked
  update public.company_settings set kyc_block_since = '2000-01-01' where tenant_id = v_kl;
  g := public.kl_booking_kyc_gate(b.id);
  out := out || format(E'\n%s new booking: blocked, reason given (%s)', case when (g->>'blocked')::boolean and not (g->>'running')::boolean and jsonb_array_length(g->'missing') > 0 then 'PASS' else 'FAIL' end, g->'missing');
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_kl, b.id, 'can', '', 992, '{}'::jsonb, 'proof.pdf', b.id || '/can/992_proof.pdf');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s arrival notice / DO / any generated document refused (%s)', case when e like 'Issuing this document is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.cro_documents (tenant_id, booking_id, status, issued_at, valid_until, cro_no, size_group, qty, version)
    values (v_kl, b.id, 'Issued', now(), current_date + 7, 'PROOF1730_CRO', '20GP', 1, 99);
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s CRO refused (%s)', case when e like 'Issuing the CRO is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.cro_documents (tenant_id, booking_id, status, cro_no, size_group, qty, version)
    values (v_kl, b.id, 'Draft', 'PROOF1730_CRO_D', '20GP', 1, 98);
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s a CRO saved as Draft (not issued) is not KYC-blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.bls (tenant_id, booking_id, role, bl_number, lifecycle, status, bl_type)
    values (v_kl, b.id, 'House', 'PROOF1730BL', 'Draft', 'Draft', 'Draft');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s BL draft refused (%s)', case when e like 'A new BL is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  begin
    update proof_bk set id = gen_random_uuid(), booking_ref = 'PROOF1730B', created_at = now();
    insert into public.bookings select * from proof_bk returning id into v_new;
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s new NVOCC booking refused (%s)', case when e like 'A new booking is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  if v_new is not null then delete from public.bookings where id = v_new; v_new := null; end if;
  begin
    update public.bookings set booking_party_id = v_party2::text where id = b.id;
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s customer change to another short party refused (%s)', case when e like 'Changing the customer is blocked: KYC%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, party_id, made_in_erp)
    values (v_kl, 'PROOF', 'AR', 'Proforma', 'Draft', b.id, v_party, true);
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s proforma on this booking refused (1510 invoice guard, booking line now 1730) (%s)', case when e like 'The proforma is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  if v_empty is not null then
    begin
      insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
      values (v_kl, v_empty, 'can', '', 993, '{}'::jsonb, 'proof.pdf', v_empty || '/can/993_proof.pdf');
      e := 'none';
    exception when others then e := sqlerrm; end;
    out := out || format(E'\n%s booking whose customer is only a typed name: not blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  end if;
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_rks, b.id, 'can', '', 994, '{}'::jsonb, 'proof.pdf', b.id || '/can/994_proof.pdf');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s a row under the RKS company skips the NVOCC check (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);

  -- 4. Admin allows the party for 30 days: not blocked, banner; a booking made now is stamped and keeps running after the override ends
  v_ov := public.kyc_override_grant(v_party, 'Papers promised by Monday');
  g := public.kl_booking_kyc_gate(b.id);
  out := out || format(E'\n%s override: not blocked, banner shows until (%s)', case when not (g->>'blocked')::boolean and (g->>'banner')::boolean
                       and (g->>'overrideUntil')::timestamptz between now() + interval '29 days' and now() + interval '31 days' then 'PASS' else 'FAIL' end, g->>'overrideUntil');
  select count(*) into n from public.kyc_overrides_list() where active and party_id = v_party;
  out := out || format(E'\n%s override list on Admin home shows it (%s)', case when n = 1 then 'PASS' else 'FAIL' end, n);
  begin
    insert into public.cro_documents (tenant_id, booking_id, status, issued_at, valid_until, cro_no, size_group, qty, version)
    values (v_kl, b.id, 'Issued', now(), current_date + 7, 'PROOF1730_CRO2', '20GP', 1, 97);
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s CRO not KYC-blocked under the override (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  begin
    update proof_bk set id = gen_random_uuid(), booking_ref = 'PROOF1730C', created_at = now(), kyc_override_id = null;
    insert into public.bookings select * from proof_bk returning id into v_new;
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s new booking not KYC-blocked under the override (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  if v_new is not null then
    out := out || format(E'\n%s new booking stamped with the override', case when (select kyc_override_id from public.bookings where id = v_new) = v_ov then 'PASS' else 'FAIL' end);
    delete from public.bookings where id = v_new; v_new := null;
  end if;
  -- the override expires by itself: the block is back
  update public.kyc_overrides set expires_at = now() - interval '1 minute' where id = v_ov;
  g := public.kl_booking_kyc_gate(b.id);
  out := out || format(E'\n%s override expired: blocked again', case when (g->>'blocked')::boolean then 'PASS' else 'FAIL' end);
  -- a booking made under that override keeps running after it ended (documents and invoices)
  update public.bookings set kyc_override_id = v_ov where id = b.id;
  g := public.kl_booking_kyc_gate(b.id);
  out := out || format(E'\n%s booking made under the override: running, banner, not blocked', case when (g->>'running')::boolean and (g->>'banner')::boolean and not (g->>'blocked')::boolean then 'PASS' else 'FAIL' end);
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_kl, b.id, 'can', '', 995, '{}'::jsonb, 'proof.pdf', b.id || '/can/995_proof.pdf');
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s its documents still issue (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, party_id, made_in_erp)
    values (v_kl, 'PROOF', 'AR', 'Proforma', 'Draft', b.id, v_party, true);
    e := 'none';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s its proforma is not KYC-blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  update public.bookings set kyc_override_id = null where id = b.id;

  -- 5. who can read the gate
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  out := out || format(E'\n%s Kinetic staff reads the gate for its own company', case when public.kl_booking_kyc_gate(b.id) is not null then 'PASS' else 'FAIL' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  out := out || format(E'\n%s a login open on RKS gets nothing for a Kinetic booking', case when public.kl_booking_kyc_gate(b.id) is null then 'PASS' else 'FAIL' end);

  raise exception 'PROOF (rolled back):%', out;
end $$;
