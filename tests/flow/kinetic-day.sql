\pset pager off
-- The same staff on the Kinetic side: nothing of the RKS rules may be felt here. Uses only calls the live version has too.
truncate flow.kept;
select flow.keep('tenant', (select id::text from public.tenants where name ilike 'kinetic%'))\g /dev/null
do $x$
declare t uuid := flow.val('tenant')::uuid; d date := (now() at time zone 'Asia/Kolkata')::date; g text := flow.gstin('AAACF7003K'); v uuid; i int;
begin
  perform flow.keep('today', d::text);
  for i in 0..30 loop perform flow.keep('d' || i, (d - i)::text), flow.keep('n' || i, (d + i)::text); end loop;
  for i in 1..9 loop perform flow.keep('c' || i, flow.box('FLOU71000' || i)); end loop;
  insert into public.parties (tenant_id, code, legal_name, display_name, party_type, roles, gstin, state, country, type_of_firm, address_line, city, postal_code, iec, pan)
  values (t, 'FLOWDAYK', 'KESTREL TRADING PRIVATE LIMITED', 'KESTREL TRADING PRIVATE LIMITED', 'Local', array['Importer', 'Exporter'], g, 'Maharashtra', 'India', 'Private Limited', '1 Test Road', 'Mumbai', '400001', '0312345679', substr(g, 3, 10)) returning id into v;
  perform flow.keep('party', v::text);
  insert into public.party_documents (party_id, tenant_id, doc_kind, document_name, storage_path)
    select v, t, 'kyc:' || r.key, r.key || '.pdf', t || '/' || v || '/' || r.key || '.pdf' from public.kyc_required('Private Limited', array['Importer', 'Exporter'], true) r;
  insert into public.vessels (tenant_id, name) values (t, 'FLOW DAY VESSEL K') returning id into v; perform flow.keep('vessel', v::text);
  insert into public.vessel_voyages (tenant_id, vessel_id, voyage, pol_eta, pol_etd, pod_eta) values (t, v, 'K001E', d - 20, d - 19, d - 6) returning id into v; perform flow.keep('voyage', v::text);
  perform flow.keep('item', (select id::text from public.invoice_items where tenant_id = t and active and sac_hsn is not null order by name, id limit 1));
  -- the counter of the credit notes starts after the ones already there
  insert into public.document_sequences (tenant_id, series, fy_code, last_value) select t, 'KLCN', 'ALL', coalesce(max(seq), 0) from public.invoices where tenant_id = t and series = 'KLCN'
    on conflict (tenant_id, series, fy_code) do update set last_value = greatest(public.document_sequences.last_value, excluded.last_value);
end $x$;
create or replace function flow.kstep(p_code text) returns text language sql stable as $$ select id::text from public.lifecycle_steps where code = p_code and tenant_id = flow.val('tenant')::uuid $$;
create or replace function flow.kboxes(p_field text, p_on text) returns text language sql stable as $$
  select format('select public.set_ff_container_dates(%L, %L, %L::jsonb)', flow.val('ff'), p_field, (select jsonb_agg(jsonb_build_object('id', c.id, 'd', p_on)) from public.ff_containers c where c.ff_shipment_id = flow.val('ff')::uuid)) $$;
create or replace function flow.kinv(p_type text, p_rate numeric, p_more jsonb) returns text language sql stable as $$
  select format('select public.save_invoice(%L::jsonb)', jsonb_build_object('doc_type', p_type, 'party_id', flow.val('party'), 'currency', 'INR', 'invoice_date', flow.val('today'),
    'lines', jsonb_build_array(jsonb_build_object('item_id', flow.val('item'), 'particulars', 'A CHARGE TYPED BY HAND', 'qty', 2, 'uom', 'NOS', 'rate', p_rate, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', 18))) || p_more) $$;
create or replace function flow.kpay(p_inv text, p_amount numeric, p_tds numeric, p_utr text) returns text language sql stable as $$
  select format('select public.record_receipt(%L, %L, %s, ''Bank transfer'', %L, %s, '''', %L, ''advice.pdf'', null)', flow.val(p_inv), flow.val('today'), p_amount, p_utr, p_tds, flow.val('tenant') || '/receipts/' || flow.val(p_inv) || '/advice.pdf') $$;

\echo
\echo == 5. KINETIC: freight booking ==
select flow.tells('Chitra', 'New booking', format('insert into public.ff_shipments (tenant_id, mode, booking_type, customer_id, customer_name, booking_party_id, origin, port_of_loading, destination, fpod, commodity, vessel_name, vessel_id, voyage_id, voyage_no, number_of_containers, free_days, hazmat_status, sell_amount)
  values (%L, ''Sea FCL'', ''Import'', %L, ''KESTREL TRADING PRIVATE LIMITED'', %L, ''Shanghai'', ''Shanghai'', ''Nhava Sheva'', ''Nhava Sheva'', ''GENERAL CARGO'', ''FLOW DAY VESSEL K'', %L, %L, ''K001E'', ''2'', 14, ''Non-Haz'', 0) returning id', flow.val('tenant'), flow.val('party'), flow.val('party'), flow.val('vessel'), flow.val('voyage')), 'ff');
select flow.tells('Chitra', 'containers', $$insert into public.ff_containers (ff_shipment_id, container_no, size_type) values ('{ff}', '{c1}', '40HC') returning container_no$$);
select flow.tells('Chitra', 'second container', $$insert into public.ff_containers (ff_shipment_id, container_no, size_type) values ('{ff}', '{c2}', '40HC') returning container_no$$);
select flow.tells('Chitra', 'line booking no., HBL, MBL', $$update public.ff_shipments set line_booking_no = 'FLOWK1', hbl_no = 'FLOWKHBL1', mbl_no = 'FLOWKMBL1', igm_no = '1234567', hbl_freight_terms = 'Prepaid' where id = '{ff}' returning hbl_no$$);
select flow.tells('Chitra', 'uploads the HBL', $$select public.add_ff_doc_file('{ff}', 'HBL', '{tenant}/{ff}/hbl.pdf', 'hbl.pdf', 1000, 'application/pdf')$$);
select flow.tells('Dhananjay', 'uploads the MBL', $$select public.add_ff_doc_file('{ff}', 'MBL', '{tenant}/{ff}/mbl.pdf', 'mbl.pdf', 1000, 'application/pdf')$$);
select flow.tells('Chitra', 'uploads the arrival notice', $$select public.add_ff_doc_file('{ff}', 'CAN', '{tenant}/{ff}/can.pdf', 'can.pdf', 1000, 'application/pdf')$$);
select flow.tells('Chitra', 'changes the voyage', $$select public.set_voyage_dates('{voyage}', '{d20}', '{d19}', '{d5}')$$);
select flow.tells('Chitra', 'the booking follows', $$select public.rks_ist_date(pod_eta) = '{d5}' from public.ff_shipments where id = '{ff}'$$);
select flow.tells('Chitra', 'an arrival date before the sailing', flow.kboxes('discharged_on', flow.val('d25')));
select flow.tells('Dhananjay', 'arrival of both', flow.kboxes('discharged_on', flow.val('d5')));
select flow.tells('Sudarshan', 'container dates', flow.kboxes('port_out_on', flow.val('d4')));
select flow.tells('Dhananjay', 'free days', $$select (public.ff_free_days('{ff}') ->> 'used') || ' used, ' || (public.ff_free_days('{ff}') ->> 'left') || ' left'$$);
select flow.tells('Dhananjay', 'last day of a container', $$select public.container_return_dates('{ff}', '[{"no":"{c1}","valid":"{n4}"}]')$$);
select flow.tells('Chitra', 'last day of a container', $$select public.container_return_dates('{ff}', '[{"no":"{c1}","valid":"{n4}"}]')$$);
select flow.tells('Chitra', 'damage', $$select public.set_ff_container_mnr('{ff}', (select id from public.ff_containers where ff_shipment_id = '{ff}' and container_no = '{c1}'), '{"depot_remark":"seen"}')$$);
select flow.tells('Chitra', 'removes a container', $$delete from public.ff_containers where ff_shipment_id = '{ff}' and container_no = '{c2}' returning container_no$$);
select flow.tells('Dhananjay', 'removes a container', $$delete from public.ff_containers where ff_shipment_id = '{ff}' and container_no = '{c1}' returning container_no$$);
select flow.tells('Chitra', 'comment', $$select public.add_record_comment('ff_shipments', '{ff}', 'Flow test', '{}'::uuid[]) is not null$$);
select flow.tells('Chitra', 'DO received', format('select public.tick_ff_step(%L, %L, %L, null)', flow.val('ff'), flow.kstep('imp_do_received'), flow.val('d1')));
select flow.tells('Chitra', 'DO release', format('select public.tick_ff_step(%L, %L, %L, null)', flow.val('ff'), flow.kstep('imp_do_release_cha'), flow.val('today')));
select flow.tells('Chitra', 'a step far back', format('select public.tick_ff_step(%L, %L, %L, %L)', flow.val('ff'), flow.kstep('imp_job_order'), '2024-01-01', 'late entry'));
select flow.tells('Chitra', 'why the DO waits', $$select public.release_blocked_reason(null, '{ff}')$$);
select flow.tells('Chitra', 'skips a step', format('select public.skip_ff_step(%L, %L, %L)', flow.val('ff'), flow.kstep('imp_arrival_notice'), 'not needed'));
\echo == 6. KINETIC: invoice and payment ==
select flow.tells('Sudarshan', 'proforma with a charge typed by hand', flow.kinv('sales', 10000, jsonb_build_object('ff_shipment_id', flow.val('ff'), 'bill_type', 'local')), 'inv');
select flow.tells('Sudarshan', 'changes it', flow.kinv('sales', 11000, jsonb_build_object('ff_shipment_id', flow.val('ff'), 'bill_type', 'local', 'id', flow.val('inv'))));
select flow.tells('Sudarshan', 'check', $$select jsonb_array_length(public.invoice_check('{inv}') -> 'faults')$$);
select flow.tells('Sudarshan', 'sends for approval', $$select public.rks_invoice_approval_send('{inv}', 'Proforma', null)$$);
create or replace function flow.kapprove() returns text language sql stable as $$ select format('select public.rks_invoice_approval_decide(%L, true) ->> ''result''', (select id from public.rks_invoice_approvals where invoice_id = flow.val('inv')::uuid and status = 'Waiting')) $$;
select flow.tells('Seema', 'approves', flow.kapprove());
select flow.tells('Siddharth', 'approves', flow.kapprove());
select flow.tells('Capt', 'gives the final yes', flow.kapprove());
select flow.tells('Chitra', 'records a payment', flow.kpay('inv', 100, 0, 'FLOWK0001'));
select flow.tells('Sudarshan', 'tax invoice before payment', $$select public.create_tax_invoice('{inv}')$$);
select flow.tells('Sudarshan', 'part payment', flow.kpay('inv', 10000, 0, 'FLOWK0001'));
select flow.tells('Sudarshan', 'the rest with 2% TDS', flow.kpay('inv', 15520, 440, 'FLOWK0002'));
select flow.tells('Sudarshan', 'more than the balance', flow.kpay('inv', 1, 0, 'FLOWK0003'));
select flow.tells('Sudarshan', 'balance', $$select balance from public.invoice_balances(array['{inv}'::uuid])$$);
select flow.tells('Sudarshan', 'tax invoice', $$select public.create_tax_invoice('{inv}')$$);
select flow.tells('Sudarshan', 'its state', $$select doc_kind || ' ' || status || ' ' || erp_ref from public.invoices where id = '{inv}'$$);
select flow.tells('Sudarshan', 'voids a payment', $$select public.void_receipt((select id from public.invoice_receipts where invoice_id = '{inv}' and tds_amount > 0), 'Wrong UTR')$$);
select flow.tells('Sudarshan', 'its state then', $$select status || ' ' || (paid_at is null) from public.invoices where id = '{inv}'$$);
select flow.tells('Sudarshan', 'records it again, 50 paise short', flow.kpay('inv', 15519.5, 440, 'FLOWK0004'));
select flow.tells('Sudarshan', 'the last paise', flow.kpay('inv', 0.5, 0, 'FLOWK0005'));
select flow.tells('Sudarshan', 'credit note', flow.kinv('credit_note', 500, jsonb_build_object('against_invoice_id', flow.val('inv'), 'ff_shipment_id', flow.val('ff'))), 'cn');
select flow.tells('Sudarshan', 'gives its reason', $$select public.set_note_reason('{cn}', 'Rate correction', 'Agreed')$$);
select flow.tells('Sudarshan', 'issues it', $$select public.create_tax_invoice('{cn}')$$);
select flow.tells('Sudarshan', 'receivables', $$select count(*) from public.receivables_ageing() where party_id = '{party}'$$);
select flow.tells('Sudarshan', 'ledger', $$select jsonb_agg(d ->> 'kind' order by d ->> 'kind') from jsonb_array_elements(public.party_ledger('{party}') -> 'docs') d$$);
select flow.tells('Chitra', 'BL number', $$select public.next_document_number('nvocc_bl', '9999')$$);
\echo == 7. KINETIC: end of the booking ==
select flow.tells('Dhananjay', 'empties back', flow.kboxes('empty_dropoff_on', flow.val('today')));
select flow.tells('Siddharth', 'releases the DO', format('select public.tick_ff_step(%L, %L, %L, null)', flow.val('ff'), flow.kstep('imp_do_release_cha'), flow.val('today')));
select flow.tells('Siddharth', 'close', $$select public.request_booking_close('{ff}', null)$$);
select flow.tells('Chitra', 'changes it after closing', $$update public.ff_shipments set remark = 'x' where id = '{ff}' returning remark$$);
\echo == 8. KINETIC: NVOCC booking ==
select flow.tells('Chitra', 'New NVOCC booking', format('insert into public.bookings (tenant_id, booking_ref, module, direction, booking_party_id, booking_party_name, booking_date, pol, pod, etd, eta, commodity, container_type, container_qty) values (%L, ''FLOW-K-NV1'', ''nvocc'', ''Export'', %L, ''KESTREL TRADING PRIVATE LIMITED'', %L, ''Nhava Sheva'', ''Jebel Ali'', %L, %L, ''GENERAL CARGO'', ''20GP'', 1) returning id', flow.val('tenant'), flow.val('party'), flow.val('today'), flow.val('n3'), flow.val('n10')), 'nv');
select flow.tells('Chitra', 'changes it', $$update public.bookings set commodity = 'COTTON', hbl_no = 'FLOWKNV1' where booking_ref = 'FLOW-K-NV1' or hbl_no = 'FLOWKNV1' returning commodity$$);
select flow.tells('Sudarshan', 'reads the amounts still open on it', $$select count(*) from public.unpaid_release_invoices((select id from public.bookings where hbl_no = 'FLOWKNV1'), null)$$);
