-- 1730 proof. Run as: begin; <1730_kl_kyc_block_nvocc.sql>; <this file>   (or after the migration is applied: begin; <this file>)
-- Everything happens inside one block that ends by raising its results, so every change (Kinetic's switch turned on, the Admin's
-- open company, the override, test rows, and the migration itself when run in the same transaction) is rolled back.
-- Test rows carry their own booking, BL and CRO numbers, so no number is drawn from a series. Each check prints PASS or FAIL.
-- Calls made "as" a person: their open company is set to Kinetic, request.jwt.claims / claim.sub carry their id, and the role is
-- authenticated (all rolled back). Rows are written as the owner; the triggers are security definer, so they act the same way.
do $$
declare
  v_kl uuid := '346b813c-572d-487a-ba55-e800f04753fd';               -- Kinetic Line
  v_rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';              -- RKS
  v_fx uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';               -- Fedrex
  v_admin uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2';            -- Admin of all three; open company set to Kinetic in this run
  v_staff uuid := 'dc205bc0-d8e9-45f5-877f-458a85249679';            -- Kinetic staff (open company: Kinetic)
  v_other uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';            -- Admin whose open company is RKS
  b record; v_party uuid; v_party2 uuid; v_rks_party uuid; v_rks_ff uuid; out text := ''; e text; g jsonb; v_ov uuid; n int; v_new uuid;
  v_rks_before text; v_pass int := 0; v_fail int := 0; ok boolean;
begin
  update public.profiles set active_tenant_id = v_kl where id = v_admin;

  -- an Export NVOCC booking whose customer is a party with KYC None (Export so a CRO can be tried)
  select x.id, x.party into b from (
    select bk.id, bk.booking_ref, bk.booking_party_id::uuid party from public.bookings bk
     where bk.tenant_id = v_kl and bk.module = 'nvocc' and not coalesce(bk.cancelled, false) and bk.direction = 'Export'
       and bk.booking_party_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' offset 0) x
   cross join lateral public.party_kyc_row(x.party) k where k.status = 'None'
   order by x.booking_ref desc limit 1;
  v_party := b.party;
  select p.id into v_party2 from public.parties p cross join lateral public.party_kyc_row(p.id) k
   where p.tenant_id = v_kl and p.id <> v_party and k.status in ('None', 'Partial') limit 1;
  select x.id, x.party into v_rks_ff, v_rks_party from (
    select s.id, s.booking_party_id party, s.created_at from public.ff_shipments s
     where s.tenant_id = v_rks and s.booking_party_id is not null offset 0) x
   cross join lateral public.party_kyc_row(x.party) k where k.status = 'None' order by x.created_at limit 1;
  select string_agg(coalesce(kyc_block_on::text, 'null') || '/' || coalesce(kyc_block_since::text, 'null'), ',') into v_rks_before
    from public.company_settings where tenant_id = v_rks;
  out := out || format(E'\nKinetic booking %s, customer %s (KYC None), second short party %s; RKS shipment %s, customer %s (KYC None)', b.id, v_party, v_party2, v_rks_ff, v_rks_party);

  -- 0. structure ---------------------------------------------------------------------------------------------------------------
  ok := exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'bookings' and column_name = 'kyc_override_id');
  out := out || format(E'\n%s bookings.kyc_override_id added', case when ok then 'PASS' else 'FAIL' end);
  ok := (select count(*) from pg_trigger where tgname in ('ab_kl_guard_kyc_booking','ab_kl_guard_kyc_doc','ab_kl_guard_kyc_cro','ab_kl_guard_kyc_bl','ab_kl_guard_kyc_do')) = 5;
  out := out || format(E'\n%s five triggers (bookings, document_versions, cro_documents, bls, kl_delivery_orders)', case when ok then 'PASS' else 'FAIL' end);
  ok := not public.kyc_block_enforced(v_kl);
  out := out || format(E'\n%s Kinetic switch is off', case when ok then 'PASS' else 'FAIL' end);
  ok := not public.kl_tenant(v_rks) and not public.kl_tenant(v_fx) and public.kl_tenant(v_kl);
  out := out || format(E'\n%s RKS and Fedrex never reach the NVOCC checks (kl_tenant false)', case when ok then 'PASS' else 'FAIL' end);
  ok := not has_function_privilege('authenticated', 'public.kl_booking_kyc_running(uuid)', 'execute')
        and not has_function_privilege('authenticated', 'public.kl_booking_kyc_party(uuid)', 'execute')
        and has_function_privilege('authenticated', 'public.kl_booking_kyc_gate(uuid)', 'execute')
        and not has_function_privilege('anon', 'public.kl_booking_kyc_gate(uuid)', 'execute');
  out := out || format(E'\n%s logins cannot run the internal readers; staff can read the gate, anon cannot', case when ok then 'PASS' else 'FAIL' end);
  ok := (select prosrc from pg_proc where proname = 'guard_kyc_invoice') like '%new.ff_shipment_id is not null and public.ff_kyc_running(new.ff_shipment_id) then return new;%';
  out := out || format(E'\n%s invoice guard keeps the freight job line word for word', case when ok then 'PASS' else 'FAIL' end);

  -- 1. switch OFF: nothing blocked, nothing shown --------------------------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  g := public.kl_booking_kyc_gate(b.id);
  reset role;
  ok := g is not null and not (g->>'blocked')::boolean and not (g->>'banner')::boolean;
  out := out || format(E'\n%s switch off: gate read as the Admin, not blocked, no banner (%s)', case when ok then 'PASS' else 'FAIL' end, g);
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_kl, b.id, 'onboard', '', 990, '{}'::jsonb, 'proof.pdf', b.id || '/onboard/990_proof.pdf');
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s switch off: a document version saves (%s)', case when e = 'saved' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.bookings (tenant_id, module, booking_ref, direction, booking_party_id, booking_party_name)
    values (v_kl, 'nvocc', 'PROOF1730A', 'Export', v_party::text, 'Proof') returning id into v_new;
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s switch off: a new booking for this customer saves (%s)', case when e = 'saved' then 'PASS' else 'FAIL' end, e);
  if v_new is not null then delete from public.bookings where id = v_new; v_new := null; end if;

  -- 2. Admin turns Kinetic's switch on (inside this rolled-back run only): bookings made before it keep running -------------------
  set local role authenticated;
  g := public.kyc_block_set(true);
  reset role;
  ok := (g->>'on')::boolean and public.kyc_block_enforced(v_kl);
  out := out || format(E'\n%s Kinetic Admin switches Kinetic on (%s)', case when ok then 'PASS' else 'FAIL' end, g);
  ok := (select string_agg(coalesce(kyc_block_on::text, 'null') || '/' || coalesce(kyc_block_since::text, 'null'), ',') from public.company_settings where tenant_id = v_rks) is not distinct from v_rks_before;
  out := out || format(E'\n%s RKS switch untouched (%s)', case when ok then 'PASS' else 'FAIL' end, v_rks_before);
  set local role authenticated;
  g := public.kl_booking_kyc_gate(b.id);
  reset role;
  ok := (g->>'banner')::boolean and (g->>'running')::boolean and not (g->>'blocked')::boolean;
  out := out || format(E'\n%s running booking: banner, not blocked', case when ok then 'PASS' else 'FAIL' end);
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_kl, b.id, 'onboard', '', 991, '{}'::jsonb, 'proof.pdf', b.id || '/onboard/991_proof.pdf');
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s running booking: a document still issues (%s)', case when e = 'saved' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.bookings (tenant_id, module, booking_ref, direction, booking_party_id, booking_party_name)
    values (v_kl, 'nvocc', 'PROOF1730B', 'Export', v_party::text, 'Proof') returning id into v_new;
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s switch on: new NVOCC booking for a KYC None customer refused (%s)', case when e like 'A new booking is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  if v_new is not null then delete from public.bookings where id = v_new; v_new := null; end if;
  begin
    insert into public.bookings (tenant_id, module, booking_ref, direction, booking_party_id, booking_party_name)
    values (v_kl, 'nvocc', 'PROOF1730T', 'Export', 'Typed name only', 'Typed name only') returning id into v_new;
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s switch on: a booking whose customer is only a typed name is not KYC-blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  if v_new is not null then
    begin
      insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
      values (v_kl, v_new, 'onboard', '', 1, '{}'::jsonb, 'proof.pdf', v_new || '/onboard/1_proof.pdf');
      e := 'saved';
    exception when others then e := sqlerrm; end;
    out := out || format(E'\n%s ... and its documents issue (%s)', case when e = 'saved' then 'PASS' else 'FAIL' end, e);
    delete from public.document_versions where booking_id = v_new; delete from public.bookings where id = v_new; v_new := null;
  end if;

  -- 3. a booking made after the switch (simulated: move the switch time back): documents, CRO, BL, invoices and new bookings blocked
  update public.company_settings set kyc_block_since = '2000-01-01' where tenant_id = v_kl;
  set local role authenticated;
  g := public.kl_booking_kyc_gate(b.id);
  reset role;
  ok := (g->>'blocked')::boolean and not (g->>'running')::boolean and jsonb_array_length(g->'missing') > 0;
  out := out || format(E'\n%s booking made after the switch: blocked, reason given (%s)', case when ok then 'PASS' else 'FAIL' end, g->'missing');
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_kl, b.id, 'can', '', 992, '{}'::jsonb, 'proof.pdf', b.id || '/can/992_proof.pdf');
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s arrival notice / DO / any generated document refused (%s)', case when e like 'Issuing this document is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.cro_documents (tenant_id, booking_id, status, issued_at, valid_until, cro_no, size_group, qty, version)
    values (v_kl, b.id, 'Issued', now(), current_date + 7, 'PROOF1730_CRO', '20GP', 1, 99);
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s CRO issue refused (%s)', case when e like 'Issuing the CRO is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.cro_documents (tenant_id, booking_id, status, cro_no, size_group, qty, version)
    values (v_kl, b.id, 'Draft', 'PROOF1730_CRO_D', '20GP', 1, 98);
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s a CRO saved as Draft (not issued) is not KYC-blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.bls (tenant_id, booking_id, role, bl_number, lifecycle, status, bl_type)
    values (v_kl, b.id, 'House', 'PROOF1730BL', 'Draft', 'Draft', 'Draft');
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s BL draft refused (%s)', case when e like 'A new BL is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.kl_delivery_orders (tenant_id, booking_id, do_no, version, deliver_to, valid_till, boxes)
    values (v_kl, b.id, 'PROOF1730-D01', 1, 'Proof', current_date + 7, '{}');
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s DO from the DO desk refused (%s)', case when e like 'Issuing the DO is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  if v_party2 is not null then
    begin
      update public.bookings set booking_party_id = v_party2::text where id = b.id;
      e := 'saved';
    exception when others then e := sqlerrm; end;
    out := out || format(E'\n%s customer changed to another short party refused (%s)', case when e like 'Changing the customer is blocked: KYC%' then 'PASS' else 'FAIL' end, e);
  end if;
  begin
    update public.bookings set customer_reference = coalesce(customer_reference, '') where id = b.id;
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s any other edit on the booking is not KYC-blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, party_id, made_in_erp)
    values (v_kl, 'PROOF', 'AR', 'Proforma', 'Draft', b.id, v_party, true);
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s proforma on this booking refused (%s)', case when e like 'The proforma is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
    values (v_rks, b.id, 'can', '', 994, '{}'::jsonb, 'proof.pdf', b.id || '/can/994_proof.pdf');
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s a row under the RKS company skips the NVOCC check (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);

  -- 4. Admin allows the party for 30 days: not blocked, banner; a booking made now is stamped and keeps running after it ends ----
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  v_ov := public.kyc_override_grant(v_party, 'Papers promised by Monday');
  g := public.kl_booking_kyc_gate(b.id);
  select count(*) into n from public.kyc_overrides_list() where active and party_id = v_party;
  reset role;
  ok := not (g->>'blocked')::boolean and (g->>'banner')::boolean
        and (g->>'overrideUntil')::timestamptz between now() + interval '29 days' and now() + interval '31 days';
  out := out || format(E'\n%s override: not blocked, banner shows until %s', case when ok then 'PASS' else 'FAIL' end, g->>'overrideUntil');
  out := out || format(E'\n%s override list on Admin home shows it (%s)', case when n = 1 then 'PASS' else 'FAIL' end, n);
  begin
    insert into public.cro_documents (tenant_id, booking_id, status, issued_at, valid_until, cro_no, size_group, qty, version)
    values (v_kl, b.id, 'Issued', now(), current_date + 7, 'PROOF1730_CRO2', '20GP', 1, 97);
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s CRO not KYC-blocked under the override (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  begin
    insert into public.bookings (tenant_id, module, booking_ref, direction, booking_party_id, booking_party_name)
    values (v_kl, 'nvocc', 'PROOF1730C', 'Export', v_party::text, 'Proof') returning id into v_new;
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s new booking saves under the override (%s)', case when e = 'saved' then 'PASS' else 'FAIL' end, e);
  if v_new is not null then
    ok := (select kyc_override_id from public.bookings where id = v_new) = v_ov;
    out := out || format(E'\n%s new booking stamped with the override', case when ok then 'PASS' else 'FAIL' end);
  end if;
  -- the override ends by itself: the block is back for the old booking, but the booking made under it keeps running
  update public.kyc_overrides set expires_at = now() - interval '1 minute' where id = v_ov;
  set local role authenticated;
  g := public.kl_booking_kyc_gate(b.id);
  reset role;
  out := out || format(E'\n%s override expired: the booking made after the switch is blocked again', case when (g->>'blocked')::boolean then 'PASS' else 'FAIL' end);
  if v_new is not null then
    set local role authenticated;
    g := public.kl_booking_kyc_gate(v_new);
    reset role;
    ok := (g->>'running')::boolean and (g->>'banner')::boolean and not (g->>'blocked')::boolean;
    out := out || format(E'\n%s booking made under the override: still running, banner, not blocked', case when ok then 'PASS' else 'FAIL' end);
    begin
      insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
      values (v_kl, v_new, 'onboard', '', 1, '{}'::jsonb, 'proof.pdf', v_new || '/onboard/1_proof.pdf');
      e := 'saved';
    exception when others then e := sqlerrm; end;
    out := out || format(E'\n%s its documents still issue (%s)', case when e = 'saved' then 'PASS' else 'FAIL' end, e);
    begin
      insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, party_id, made_in_erp)
      values (v_kl, 'PROOF', 'AR', 'Proforma', 'Draft', v_new, v_party, true);
      e := 'saved';
    exception when others then e := sqlerrm; end;
    out := out || format(E'\n%s its proforma is not KYC-blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  end if;

  -- 5. who can read the gate ------------------------------------------------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  set local role authenticated;
  ok := public.kl_booking_kyc_gate(b.id) is not null;
  reset role;
  out := out || format(E'\n%s Kinetic staff reads the gate for its own company', case when ok then 'PASS' else 'FAIL' end);
  perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_other::text, true);
  set local role authenticated;
  ok := public.kl_booking_kyc_gate(b.id) is null;
  reset role;
  out := out || format(E'\n%s a login open on RKS gets nothing for a Kinetic booking', case when ok then 'PASS' else 'FAIL' end);

  -- 6. RKS unchanged (its switch is on on live) -----------------------------------------------------------------------------------
  begin
    insert into public.bookings (tenant_id, module, booking_ref, direction, booking_party_id, booking_party_name)
    values (v_rks, 'nvocc', 'PROOF1730R', 'Export', v_rks_party::text, 'Proof') returning id into v_new;
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s RKS: a row in bookings under RKS for a KYC None party skips the NVOCC check (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  if v_new is not null then
    begin
      insert into public.document_versions (tenant_id, booking_id, doc_type, equipment_group, version, snapshot, file_name, storage_path)
      values (v_rks, v_new, 'can', '', 1, '{}'::jsonb, 'proof.pdf', v_new || '/can/1_proof.pdf');
      insert into public.bls (tenant_id, booking_id, role, bl_number, lifecycle, status, bl_type)
      values (v_rks, v_new, 'House', 'PROOF1730RBL', 'Draft', 'Draft', 'Draft');
      e := 'saved';
    exception when others then e := sqlerrm; end;
    out := out || format(E'\n%s RKS: its document and BL rows are not KYC-blocked (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  end if;
  begin
    insert into public.invoices (tenant_id, series, type, doc_kind, status, ff_shipment_id, party_id, made_in_erp)
    values (v_rks, 'PROOF', 'AR', 'Proforma', 'Draft', v_rks_ff, v_rks_party, true);
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s RKS: proforma on a freight job made before RKS''s switch is not KYC-blocked, as before (%s)', case when e not like '%KYC%' then 'PASS' else 'FAIL' end, e);
  update public.ff_shipments set kyc_override_id = null where id = v_rks_ff;
  update public.company_settings set kyc_block_since = '2000-01-01' where tenant_id = v_rks;
  begin
    insert into public.invoices (tenant_id, series, type, doc_kind, status, ff_shipment_id, party_id, made_in_erp)
    values (v_rks, 'PROOF', 'AR', 'Proforma', 'Draft', v_rks_ff, v_rks_party, true);
    e := 'saved';
  exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s RKS: the same proforma on a freight job made after the switch is still refused by 1510 (%s)', case when e like 'The proforma is blocked: KYC None%' then 'PASS' else 'FAIL' end, e);

  select count(*) filter (where l like 'PASS%'), count(*) filter (where l like 'FAIL%') into v_pass, v_fail
    from unnest(string_to_array(out, E'\n')) l;
  raise exception 'PROOF 1730 (rolled back): % PASS, % FAIL%', v_pass, v_fail, out;
end $$;
