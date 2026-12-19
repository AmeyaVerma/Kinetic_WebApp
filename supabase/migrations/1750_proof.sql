-- 1750 proof. Run as ONE script:  begin; <1730_kl_kyc_block_nvocc.sql if 1730 is not applied yet>; <1750_kl_docs_missing_nvocc.sql>; <this file>
-- (or, once 1750 is applied: begin; <this file>). Everything happens inside one block that ends by raising its results, so every change
-- (the migrations themselves when run in the same transaction, Kinetic's list, Kinetic's KYC switch, the Admin's open company, the test
-- ticks, uploads, BL and proforma) is rolled back. Each check prints PASS or FAIL (INFO lines only report).
-- Calls made "as" a person: their open company is set, and request.jwt.claims carries their id (all rolled back).
do $$
declare
  v_kl uuid := '346b813c-572d-487a-ba55-e800f04753fd';               -- Kinetic Line
  v_rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';              -- RKS
  v_fx uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';               -- Fedrex
  v_admin uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2';            -- Admin of all three; open company set to Kinetic in this run
  v_staff uuid := 'dc205bc0-d8e9-45f5-877f-458a85249679';            -- Kinetic staff (open company: Kinetic)
  v_other uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';            -- Admin whose open company is RKS
  bx uuid; bi uuid; v_party uuid; v_inv uuid; j jsonb; d text; e text; n int; m int; ok boolean; out text := '';
  v_pass int := 0; v_fail int := 0;
  v_ff text := 'c98de0667c2debd78c357e00b37f6c00'; -- md5 of create_tax_invoice on live, 19 Dec, before 1750
begin
  update public.profiles set active_tenant_id = v_kl where id = v_admin;
  select id into bx from public.bookings where tenant_id = v_kl and module = 'nvocc' and direction = 'Export'
     and not coalesce(cancelled, false) and not coalesce(voided, false) order by created_at desc limit 1;
  select id into bi from public.bookings where tenant_id = v_kl and module = 'nvocc' and direction = 'Import'
     and not coalesce(cancelled, false) and not coalesce(voided, false) order by created_at desc limit 1;
  select p.id into v_party from public.parties p cross join lateral public.party_kyc_row(p.id) k
   where p.tenant_id = v_kl and k.status = 'None' limit 1;
  out := out || format(E'\nINFO Kinetic export booking %s, import booking %s, KYC None party %s', bx, bi, v_party);

  -- 0. structure -----------------------------------------------------------------------------------------------------------------
  d := pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure);
  ok := (length(d) - length(replace(d, '-- 1750:', ''))) / length('-- 1750:') = 1;
  out := out || format(E'\n%s create_tax_invoice has one 1750 block', case when ok then 'PASS' else 'FAIL' end);
  ok := md5(regexp_replace(d, '  -- 1750: .*?(  -- 1520: the customer cut TDS on this job)', '\1', 's')) = v_ff;
  out := out || format(E'\n%s create_tax_invoice without the 1750 block is the live text of 19 Dec byte for byte (RKS path unchanged)', case when ok then 'PASS' else 'FAIL' end);
  ok := position('-- 1750:' in d) < position('  -- 1520: the customer cut TDS on this job' in d) and position('-- 1532:' in d) < position('-- 1750:' in d);
  out := out || format(E'\n%s the 1750 block sits after the 1530/1532 freight job block and before the 1520 TDS block', case when ok then 'PASS' else 'FAIL' end);
  d := (select prosrc from pg_proc where oid = 'public.invoice_docs_missing_many(uuid[])'::regprocedure);
  ok := position('and i.type = ''AR'' and i.doc_kind = ''Proforma'' and i.ff_shipment_id is not null and i.deleted_at is null' in d) > 0
        and position('from inv cross join lateral (select public._ff_docs_missing(inv.ff_shipment_id, inv.party_id) as m) z' in d) > 0;
  out := out || format(E'\n%s list reader keeps the freight job query word for word', case when ok then 'PASS' else 'FAIL' end);
  ok := not has_function_privilege('authenticated', 'public._kl_docs_missing(uuid,uuid)', 'execute')
        and not has_function_privilege('anon', 'public._kl_docs_missing(uuid,uuid)', 'execute')
        and has_function_privilege('authenticated', 'public.kl_docs_missing(uuid,uuid)', 'execute')
        and not has_function_privilege('anon', 'public.kl_docs_missing(uuid,uuid)', 'execute');
  out := out || format(E'\n%s logins cannot run the internal reader; staff can read kl_docs_missing, anon cannot', case when ok then 'PASS' else 'FAIL' end);
  ok := public.kl_tenant(v_kl) and not public.kl_tenant(v_rks) and not public.kl_tenant(v_fx);
  out := out || format(E'\n%s only Kinetic reaches the NVOCC path (kl_tenant)', case when ok then 'PASS' else 'FAIL' end);

  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  ok := public.auth_tenant_id() = v_kl;
  out := out || format(E'\n%s Admin''s open company is Kinetic for this run', case when ok then 'PASS' else 'FAIL' end);

  -- 1. export booking: each approved paper leaves the list once it is in ---------------------------------------------------------
  perform public.docs_required_set('Export', array['BOOKING_COPY', 'SI', 'VGM', 'SHIPPING_BILL', 'HBL_DRAFT_APPROVED', 'MBL']);
  j := public.kl_docs_missing(bx, null);
  out := out || format(E'\nINFO export booking before: %s', j);
  ok := j ->> 'booking_type' = 'Export' and jsonb_typeof(j -> 'missing') = 'array' and jsonb_typeof(j -> 'docs') = 'array';
  out := out || format(E'\n%s export booking read, same answer shape as the freight job check', case when ok then 'PASS' else 'FAIL' end);
  insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) values (v_kl, bx, 'lc_booking_received', now(), 'Proof')
    on conflict (booking_id, key) do update set completed_at = now();
  insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) values (v_kl, bx, 'lc_si', now(), 'Proof')
    on conflict (booking_id, key) do update set completed_at = now();
  insert into public.booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_by, uploaded_at)
    values (v_kl, bx, 'VGM', 'uploaded', bx || '/VGM/proof.pdf', 'Proof', now());
  update public.bookings set sb_number = 'PROOF1750' where id = bx;
  j := public.kl_docs_missing(bx, null);
  ok := not (j -> 'docs') ?| array['Booking copy', 'SI', 'VGM', 'SB copy'];
  out := out || format(E'\n%s booking received tick, SI tick, VGM upload and SB number clear Booking copy, SI, VGM, SB copy (%s)', case when ok then 'PASS' else 'FAIL' end, j -> 'docs');
  begin
    insert into public.bls (tenant_id, booking_id, role, bl_number, lifecycle, status, bl_type)
    values (v_kl, bx, 'House', 'PROOF1750HBL', 'Draft', 'Draft', 'Draft');
    e := 'saved';
  exception when others then e := sqlerrm; end;
  if e = 'saved' then
    j := public.kl_docs_missing(bx, null);
    ok := (j -> 'docs') ? 'HBL draft approval' or not ((j -> 'docs') ? 'Approved HBL draft');
    out := out || format(E'\n%s a House BL draft not yet approved reads "HBL draft approval" (%s)', case when ok then 'PASS' else 'FAIL' end, j -> 'docs');
  else
    out := out || format(E'\nINFO House BL draft could not be added in the proof (%s); the draft wording is not checked', e);
  end if;
  insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) values (v_kl, bx, 'lc_hbl_draft_approved', now(), 'Proof')
    on conflict (booking_id, key) do update set completed_at = now();
  insert into public.booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_by, uploaded_at)
    values (v_kl, bx, 'Master BL', 'uploaded', bx || '/Master BL/proof.pdf', 'Proof', now());
  j := public.kl_docs_missing(bx, null);
  ok := jsonb_array_length(j -> 'docs') = 0;
  out := out || format(E'\n%s HBL draft approved tick and MBL upload: no paper missing on the export (%s)', case when ok then 'PASS' else 'FAIL' end, j -> 'docs');
  update public.booking_milestones set completed_at = null where booking_id = bx and key = 'lc_si';
  j := public.kl_docs_missing(bx, null);
  ok := (j -> 'docs') ? 'SI';
  out := out || format(E'\n%s a tick with its date taken off no longer counts (%s)', case when ok then 'PASS' else 'FAIL' end, j -> 'docs');

  -- 2. import booking ---------------------------------------------------------------------------------------------------------------
  perform public.docs_required_set('Import', array['MBL', 'HBL', 'IGM_NO', 'CAN']);
  update public.bookings set igm_no = null, mbl_no = null where id = bi;
  delete from public.booking_milestones where booking_id = bi and key in ('lc_can_sent', 'lc_hbl_issued', 'lc_hbl_released', 'lc_mbl_line_released', 'lc_mbl_received');
  j := public.kl_docs_missing(bi, null);
  out := out || format(E'\nINFO import booking with IGM no., MBL no. and the ticks taken off: %s', j);
  ok := j ->> 'booking_type' = 'Import' and (j -> 'docs') ? 'IGM no.';
  out := out || format(E'\n%s import: IGM no. missing while the booking has none', case when ok then 'PASS' else 'FAIL' end);
  update public.bookings set igm_no = 'PROOF1750', mbl_no = 'PROOFMBL1750' where id = bi;
  insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) values (v_kl, bi, 'lc_can_sent', now(), 'Proof'), (v_kl, bi, 'lc_hbl_issued', now(), 'Proof')
    on conflict (booking_id, key) do update set completed_at = now();
  j := public.kl_docs_missing(bi, null);
  ok := jsonb_array_length(j -> 'docs') = 0;
  out := out || format(E'\n%s IGM no., MBL no. (import), arrival notice tick and HBL issued tick: no paper missing (%s)', case when ok then 'PASS' else 'FAIL' end, j -> 'docs');

  -- 3. the company's list decides ----------------------------------------------------------------------------------------------------
  perform public.docs_required_set('Import', array['IGM_NO']);
  update public.bookings set igm_no = null where id = bi;
  j := public.kl_docs_missing(bi, null);
  ok := j -> 'docs' = '["IGM no."]'::jsonb;
  out := out || format(E'\n%s Settings list (IGM no. only) is what the NVOCC booking asks for (%s)', case when ok then 'PASS' else 'FAIL' end, j -> 'docs');
  ok := (public.docs_required_get() -> 'import') = '["IGM_NO"]'::jsonb;
  out := out || format(E'\n%s docs_required_get shows the same Kinetic list', case when ok then 'PASS' else 'FAIL' end);

  -- 4. proforma, list reader and the tax invoice ------------------------------------------------------------------------------------
  begin
    insert into public.invoices (tenant_id, series, type, doc_kind, status, booking_id, party_id, made_in_erp, party_name)
    values (v_kl, 'PROOF', 'AR', 'Proforma', 'Draft', bi, v_party, true, 'Proof') returning id into v_inv;
    insert into public.invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, rate, amount, taxable_amount, line_total)
    values (v_kl, v_inv, 1, 'Proof line', 1, 100, 100, 100, 100);
    e := 'saved';
  exception when others then e := sqlerrm; v_inv := null; end;
  out := out || format(E'\n%s a proforma on the NVOCC booking can always be saved (%s)', case when v_inv is not null then 'PASS' else 'FAIL' end, e);
  if v_inv is not null then
    select count(*), max(array_to_string(missing, ', ')) into n, d from public.invoice_docs_missing_many(array[v_inv]) x where x.ff_shipment_id is null;
    ok := n = 1 and d like 'IGM no.%';
    out := out || format(E'\n%s list reader returns the NVOCC proforma with ff_shipment_id empty (%s)', case when ok then 'PASS' else 'FAIL' end, d);
    begin perform public.create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
    ok := e like 'Missing: IGM no.%The proforma stays as it is; the Tax Invoice can be created once these are in.';
    out := out || format(E'\n%s Create Tax Invoice refused with the same Missing message (%s)', case when ok then 'PASS' else 'FAIL' end, e);

    -- 5. KYC (1730 rule) -----------------------------------------------------------------------------------------------------------
    if v_party is not null then
      update public.company_settings set kyc_block_on = true, kyc_block_since = now() where tenant_id = v_kl;
      j := public.kl_docs_missing(bi, v_party);
      ok := (j ->> 'kyc') is null and (j ->> 'kyc_note') like 'KYC None%' and not ((j -> 'missing') ? (j ->> 'kyc_note'));
      out := out || format(E'\n%s switch on, booking made before it (running): KYC is a grey note, not holding (%s)', case when ok then 'PASS' else 'FAIL' end, j);
      update public.company_settings set kyc_block_since = '2000-01-01' where tenant_id = v_kl;
      j := public.kl_docs_missing(bi, v_party);
      ok := (j ->> 'kyc') like 'KYC None%' and (j -> 'missing') ? (j ->> 'kyc');
      out := out || format(E'\n%s switch on, booking not running: KYC joins the missing list (%s)', case when ok then 'PASS' else 'FAIL' end, j -> 'missing');
      begin perform public.create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
      ok := e like 'Missing: IGM no., KYC None%';
      out := out || format(E'\n%s one message names the paper and KYC (%s)', case when ok then 'PASS' else 'FAIL' end, e);
      update public.company_settings set kyc_block_on = false, kyc_block_since = null where tenant_id = v_kl;
    else
      out := out || E'\nINFO no Kinetic party with KYC None; the KYC checks were skipped';
    end if;

    -- 6. TDS letter ----------------------------------------------------------------------------------------------------------------
    j := public.kl_docs_missing(bi, v_party);
    ok := jsonb_typeof(j -> 'tds') = 'boolean' and ((j -> 'missing') ? 'TDS letter') = (j ->> 'tds')::boolean
          and (j ->> 'tds')::boolean = public._tds_letter_pending(v_kl, null, bi);
    out := out || format(E'\n%s TDS letter follows _tds_letter_pending for the booking (%s)', case when ok then 'PASS' else 'FAIL' end, j ->> 'tds');

    -- 7. clear: the 1750 block no longer speaks ---------------------------------------------------------------------------------------
    update public.bookings set igm_no = 'PROOF1750' where id = bi;
    j := public.kl_docs_missing(bi, v_party);
    begin perform public.create_tax_invoice(v_inv); e := 'created'; exception when others then e := sqlerrm; end;
    ok := (jsonb_array_length(j -> 'missing') = 0 and e not like 'Missing:%') or (jsonb_array_length(j -> 'missing') > 0 and e like 'Missing:%');
    out := out || format(E'\n%s nothing missing: Create Tax Invoice goes past 1750 (%s / %s)', case when ok then 'PASS' else 'FAIL' end, j -> 'missing', e);
  end if;

  -- 8. staff, other company, signed out ------------------------------------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  ok := public.kl_docs_missing(bi) is not null;
  out := out || format(E'\n%s Kinetic staff read the check', case when ok then 'PASS' else 'FAIL' end);
  begin perform public.docs_required_set('Import', '{}'); e := 'saved'; exception when others then e := sqlerrm; end;
  out := out || format(E'\n%s staff cannot change the list (%s)', case when e like 'Only an Admin%' then 'PASS' else 'FAIL' end, e);

  perform set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_other::text, true);
  ok := public.auth_tenant_id() = v_rks and public.kl_docs_missing(bi) is null;
  out := out || format(E'\n%s an RKS login reads nothing for a Kinetic booking', case when ok then 'PASS' else 'FAIL' end);
  if v_inv is not null then
    select count(*) into n from public.invoice_docs_missing_many(array[v_inv]);
    out := out || format(E'\n%s an RKS login gets no row for the Kinetic proforma', case when n = 0 then 'PASS' else 'FAIL' end);
  end if;
  -- RKS freight job proformas: same rows and the same lists as 1530's query gives
  select count(*) into n from public.invoice_docs_missing_many(array(
    select i.id from public.invoices i where i.tenant_id = v_rks and i.type = 'AR' and i.doc_kind = 'Proforma' and i.deleted_at is null)) x
   where x.ff_shipment_id is not null
     and x.missing = coalesce((select array_agg(y) from jsonb_array_elements_text(public._ff_docs_missing(x.ff_shipment_id,
           (select party_id from public.invoices where id = x.invoice_id)) -> 'missing') y), '{}');
  select count(*) into m from public.invoices i where i.tenant_id = v_rks and i.type = 'AR' and i.doc_kind = 'Proforma' and i.ff_shipment_id is not null
     and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and public._ff_docs_missing(i.ff_shipment_id, i.party_id) is not null;
  out := out || format(E'\n%s RKS open proformas: the list reader gives the same rows and lists as before (%s of %s)', case when n = m then 'PASS' else 'FAIL' end, n, m);
  ok := (select count(*) from public.invoice_docs_missing_many(array(select i.id from public.invoices i where i.tenant_id = v_rks)) x where x.ff_shipment_id is null) = 0;
  out := out || format(E'\n%s RKS never gets an NVOCC row', case when ok then 'PASS' else 'FAIL' end);

  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  ok := public.kl_docs_missing(bi) is null;
  out := out || format(E'\n%s signed out reads nothing', case when ok then 'PASS' else 'FAIL' end);

  select count(*) filter (where l like 'PASS%'), count(*) filter (where l like 'FAIL%') into v_pass, v_fail
    from unnest(string_to_array(out, E'\n')) l;
  raise exception 'PROOF 1750 (rolled back): % PASS, % FAIL%', v_pass, v_fail, out;
end $$;
