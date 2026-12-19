-- 1520 proof. Run as ONE script with the migration pasted where marked. It ends by raising its result as an error, so nothing is kept.
-- Signed in as an RKS Admin (claims set below), on RKS proforma 3ddc8e68 (RKSF2627000001: taxable 10,000, total 11,800, party with no TDS
-- section, so 194C 1% / 2%). Every row of the result should say ok = true.
begin;
-- >>> 1520_tds_letter_and_form16a.sql goes here <<<

create temp table pr (n serial, check_name text, ok boolean, detail text) on commit drop;
select set_config('request.jwt.claims', json_build_object('sub', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'role', 'authenticated')::text, true);
update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';

do $$
declare v_inv uuid := '3ddc8e68-59e2-4397-b7e4-5a53e095ff3e'; v_ff uuid; v_r jsonb; v_j jsonb; v_err text; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select ff_shipment_id into v_ff from public.invoices where id = v_inv;
  insert into pr (check_name, ok, detail) values ('signed in at RKS as Admin', public.auth_tenant_id() = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and public.auth_role() = 'admin', public.auth_role());
  -- part payment: 5,000 of 11,800 is not TDS
  v_j := public.tds_short_check(v_inv, 5000);
  insert into pr (check_name, ok, detail) values ('5,000 paid: rest is not TDS', (v_j ->> 'match_rate') is null, v_j::text);
  -- 11,600 paid: the 200 left is 2% of 10,000
  v_j := public.tds_short_check(v_inv, 11600);
  insert into pr (check_name, ok, detail) values ('11,600 paid: rest 200 = 2% TDS', (v_j ->> 'match_rate')::numeric = 2 and (v_j ->> 'tds')::numeric = 200, v_j::text);
  v_j := public.tds_short_check(v_inv, 11695);
  insert into pr (check_name, ok, detail) values ('11,695 paid: rest 105 = 1% TDS within Rs 10', (v_j ->> 'match_rate')::numeric = 1, v_j::text);
  v_j := public.tds_short_check(v_inv, 11500);
  insert into pr (check_name, ok, detail) values ('11,500 paid: rest 300 is a part payment', (v_j ->> 'match_rate') is null, v_j::text);
  insert into pr (check_name, ok, detail) values ('no TDS letter needed before any receipt', not public.tds_letter_pending(v_ff, null), null);

  v_r := public.record_receipt(v_inv, v_today, 11600, 'Bank transfer', 'UTR-PROOF-1520', 0, null, null, null, null);
  insert into pr (check_name, ok, detail) values ('receipt on a Proforma is taken, TDS 200 found by itself', (v_r ->> 'tds_auto')::boolean and (v_r ->> 'tds')::numeric = 200 and (v_r ->> 'balance')::numeric = 0, v_r::text);
  insert into pr (check_name, ok, detail) values ('the Proforma is not marked Paid', exists (select 1 from public.invoices where id = v_inv and doc_kind = 'Proforma' and paid_at is null and status = 'Draft'), null);
  insert into pr (check_name, ok, detail) values ('job now waits for the TDS letter', public.tds_letter_pending(v_ff, null) and (v_r ->> 'tds_letter_pending')::boolean, null);
  insert into pr (check_name, ok, detail) values ('the list of jobs waiting has it', exists (select 1 from public.tds_letters_pending() x where x.ff_shipment_id = v_ff and x.tds_inr = 200), null);
  v_j := public.tds_letter_status(v_ff, null);
  insert into pr (check_name, ok, detail) values ('status: cut, pending, one TDS receipt', (v_j ->> 'pending')::boolean and jsonb_array_length(v_j -> 'receipts') = 1, v_j::text);

  begin
    perform public.create_tax_invoice(v_inv);
    insert into pr (check_name, ok, detail) values ('Tax Invoice refused while the letter is missing', false, 'it was created');
  exception when others then
    insert into pr (check_name, ok, detail) values ('Tax Invoice refused while the letter is missing', sqlerrm like 'Waiting for TDS letter%', sqlerrm);
  end;

  -- the letter, uploaded by Finance into the receipts folder (a storage row stands in for the uploaded file)
  insert into storage.objects (bucket_id, name) values ('ff-doc-files', '1aca8f16-a17c-4a99-96a9-a67302d0a430/receipts/tds-letters/' || v_ff || '/proof.pdf');
  perform public.add_tds_letter(v_ff, '1aca8f16-a17c-4a99-96a9-a67302d0a430/receipts/tds-letters/' || v_ff || '/proof.pdf', 'proof.pdf', 1000, 'application/pdf');
  insert into pr (check_name, ok, detail) values ('letter in: job no longer waits', not public.tds_letter_pending(v_ff, null), null);
  begin
    perform public.add_tds_letter(v_ff, '1aca8f16-a17c-4a99-96a9-a67302d0a430/elsewhere/x.pdf', 'x.pdf', 1000, 'application/pdf');
    insert into pr (check_name, ok, detail) values ('a letter outside the two folders is refused', false, 'accepted');
  exception when others then insert into pr (check_name, ok, detail) values ('a letter outside the two folders is refused', sqlerrm like 'That file path%', sqlerrm);
  end;

  perform public.create_tax_invoice(v_inv);
  insert into pr (check_name, ok, detail) values ('Tax Invoice created after the letter, and Paid (receipts settle it)',
    exists (select 1 from public.invoices where id = v_inv and doc_kind = 'Tax Invoice' and status = 'Paid' and paid_at is not null), (select status from public.invoices where id = v_inv));
  insert into pr (check_name, ok, detail) values ('the Tax Invoice is not held back now', public.invoice_tds_block(v_inv) is null, null);
  -- take the letter away again: the created Tax Invoice is held back from view and download
  update public.ff_doc_files set deleted_at = now() where ff_shipment_id = v_ff and slot = 'TDS_LETTER';
  insert into pr (check_name, ok, detail) values ('without the letter the Tax Invoice is held back', public.invoice_tds_block(v_inv) like 'Waiting for TDS letter%', public.invoice_tds_block(v_inv));

  -- Form 16A
  insert into pr (check_name, ok, detail) values ('Form 16A list has this customer-quarter, not due yet',
    exists (select 1 from public.tds_form16a_list(public.fy_code(v_today::timestamptz)) x where x.tds_inr = 200 and x.quarter = public.tds_quarter_of(v_today) and x.status = 'Not due yet'
              and x.due_on = public.form16a_due_on(public.fy_code(v_today::timestamptz), public.tds_quarter_of(v_today))), null);
  insert into pr (check_name, ok, detail) values ('due dates: Q1 15 Aug, Q2 15 Nov, Q3 15 Feb, Q4 15 Jun',
    public.form16a_due_on('2627', 1) = date '2026-08-15' and public.form16a_due_on('2627', 2) = date '2026-11-15' and public.form16a_due_on('2627', 3) = date '2027-02-15' and public.form16a_due_on('2627', 4) = date '2027-06-15', null);
  perform public.save_form16a((select party_id from public.invoices where id = v_inv), public.fy_code(v_today::timestamptz), public.tds_quarter_of(v_today), 'CERT-PROOF', v_today, null, null);
  insert into pr (check_name, ok, detail) values ('Form 16A saved shows Received',
    exists (select 1 from public.tds_form16a_list(public.fy_code(v_today::timestamptz)) x where x.tds_inr = 200 and x.status = 'Received' and x.cert_no = 'CERT-PROOF'), null);
  insert into pr (check_name, ok, detail) values ('the bell still works (rks_alerts runs)', (select count(*) >= 0 from public.rks_alerts()), null);
  insert into pr (check_name, ok, detail) values ('the bell knows Form 16A', position('tds_form16a' in pg_get_functiondef('public.rks_alerts()'::regprocedure)) > 0, null);
end $$;

-- the result comes back as the error text, so the whole run is undone whatever the client does with transactions
do $$ begin
  raise exception 'PROOF 1520: % of % ok || %', (select count(*) filter (where ok) from pr), (select count(*) from pr),
    (select string_agg(n || '. ' || case when ok then 'ok ' else 'FAIL ' end || check_name || coalesce(' [' || left(detail, 160) || ']', ''), ' || ' order by n) from pr);
end $$;
rollback;
