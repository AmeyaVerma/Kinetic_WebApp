\pset pager off
-- ── the ground: a made-up customer, agent, line and vessel. All names here are invented ────────────────────────────────────
select flow.keep('tenant', (select id::text from public.tenants where name ilike 'rks%'))\g /dev/null
select flow.keep('today', (now() at time zone 'Asia/Kolkata')::date::text)\g /dev/null
do $x$
declare t uuid := flow.val('tenant')::uuid; d date := flow.val('today')::date; g text; v uuid; i int;
begin
  for i in 0..30 loop perform flow.keep('d' || i, (d - i)::text), flow.keep('n' || i, (d + i)::text); end loop;
  for i in 1..2 loop
    g := flow.gstin(case i when 1 then 'AAACF7001K' else 'AAACF7002K' end);
    insert into public.parties (tenant_id, code, legal_name, display_name, party_type, roles, gstin, state, country, type_of_firm, address_line, city, postal_code, iec, pan)
    values (t, 'FLOWDAY' || i, case i when 1 then 'ZEPHYRA' else 'QUILLOTA' end || ' TRADING PRIVATE LIMITED', case i when 1 then 'ZEPHYRA' else 'QUILLOTA' end || ' TRADING PRIVATE LIMITED', 'Local', array['Importer', 'Exporter'],
            g, 'Maharashtra', 'India', 'Private Limited', '1 Test Road', 'Mumbai', '400001', '0312345678', substr(g, 3, 10)) returning id into v;
    perform flow.keep('party' || i, v::text);
    insert into public.party_documents (party_id, tenant_id, doc_kind, document_name, storage_path)
      select v, t, 'kyc:' || r.key, r.key || '.pdf', t || '/' || v || '/' || r.key || '.pdf' from public.kyc_required('Private Limited', array['Importer', 'Exporter'], true) r;
    insert into public.party_zoho_links (tenant_id, party_id, zoho_contact_id) values (t, v, 'FLOW-CONTACT-' || i);
  end loop;
  insert into public.agents (tenant_id, name, country) values (t, 'FLOW DAY AGENT', 'China') returning id into v; perform flow.keep('agent', v::text);
  insert into public.lines (tenant_id, name) values (t, 'FLOW DAY LINE') returning id into v; perform flow.keep('line', v::text);
  insert into public.vessels (tenant_id, name) values (t, 'FLOW DAY VESSEL') returning id into v; perform flow.keep('vessel', v::text);
  insert into public.vessel_voyages (tenant_id, vessel_id, voyage, pol_eta, pol_etd, pod_eta) values (t, v, 'V001E', d - 25, d - 24, d - 6) returning id into v; perform flow.keep('voyage', v::text);
  insert into public.vessel_voyages (tenant_id, vessel_id, voyage, pol_eta, pol_etd, pod_eta) values (t, flow.val('vessel')::uuid, 'V002W', d + 2, d + 3, d + 20) returning id into v; perform flow.keep('voyage_x', v::text);
  for i in 1..9 loop perform flow.keep('c' || i, flow.box('FLOU70000' || i)); end loop;
  perform flow.keep('freight_item', (select id::text from public.invoice_items where tenant_id = t and name = 'OCEAN FREIGHT' and active limit 1)),
          flow.keep('local_item', (select id::text from public.invoice_items where tenant_id = t and name = 'IMPORT LOCAL CHARGES' and active limit 1)),
          flow.keep('thc_item', (select id::text from public.invoice_items where tenant_id = t and name = 'LOCAL TERMINAL HANDLING CHARGES' and active limit 1));
  update public.rks_invoice_approval_rules set third_away = false, third_away_until = null where tenant_id = t;
end $x$;
create or replace function flow.step(p_code text) returns text language sql stable as $$ select id::text from public.lifecycle_steps where code = p_code and tenant_id = flow.val('tenant')::uuid $$;
create or replace function flow.tick(p_ff text, p_code text, p_on text, p_note text default null) returns text language sql stable as $$ select format('select public.tick_ff_step(%L, %L, %L, %L)', flow.val(p_ff), flow.step(p_code), p_on, p_note) $$;
create or replace function flow.boxes(p_ff text, p_field text, p_on text) returns text language sql stable as $$
  select format('select public.set_ff_container_dates(%L, %L, %L::jsonb)', flow.val(p_ff), p_field, (select jsonb_agg(jsonb_build_object('id', c.id, 'd', p_on)) from public.ff_containers c where c.ff_shipment_id = flow.val(p_ff)::uuid)) $$;
create or replace function flow.invoice(p_ff text, p_party text, p_kind text, p_lines jsonb, p_more jsonb default '{}') returns text language sql stable as $$
  select format('select public.save_invoice(%L::jsonb)', jsonb_build_object('doc_type', 'sales', 'ff_shipment_id', flow.val(p_ff), 'party_id', flow.val(p_party), 'currency', 'INR', 'invoice_date', flow.val('today'), 'bill_type', p_kind, 'lines', p_lines) || p_more) $$;
create or replace function flow.line(p_item text, p_name text, p_qty numeric, p_rate numeric, p_gst numeric) returns jsonb language sql stable as $$
  select jsonb_build_object('item_id', flow.val(p_item), 'particulars', p_name, 'qty', p_qty, 'uom', 'CONTAINER', 'rate', p_rate, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', p_gst) $$;
create or replace function flow.request(p_inv text) returns text language sql stable as $$ select id::text from public.rks_invoice_approvals where invoice_id = flow.val(p_inv)::uuid and status in ('Waiting', 'Approved') order by sent_at desc limit 1 $$;
create or replace function flow.approve(p_inv text) returns text language sql stable as $$ select format('select public.rks_invoice_approval_decide(%L, true)', flow.request(p_inv)) $$;
create or replace function flow.total(p_inv text) returns numeric language sql stable as $$ select grand_total from public.invoices where id = flow.val(p_inv)::uuid $$;
create or replace function flow.pay(p_inv text, p_amount numeric, p_tds numeric, p_utr text) returns text language sql stable as $$
  select format('select public.record_receipt(%L, %L, %s, ''Bank transfer'', %L, %s, '''', %L, ''advice.pdf'', null)', flow.val(p_inv), flow.val('today'), p_amount, p_utr, p_tds, flow.val('tenant') || '/receipts/' || flow.val(p_inv) || '/advice.pdf') $$;
create or replace function flow.zoho(p_inv text) returns text language plpgsql as $$ -- the Zoho link's own answer: Zoho made it, and it is paid there
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true);
  perform public.record_zoho_push(flow.val(p_inv)::uuid, 'FLOW-' || p_inv, p_inv, 'Sent', 'flow');
  perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.role', '', true);
  return flow.look('Zoho link: ' || p_inv || ' is linked and still Paid', format('select status from public.invoices where id = %L', flow.val(p_inv)), 'Paid');
exception when others then return format('FAIL Zoho link of %s: %s', p_inv, sqlerrm);
end $$;
create or replace function flow.book(p_who text, p_what text, p_keep text, p_row jsonb, p_more jsonb) returns text language plpgsql as $$
begin return flow.does(p_who, p_what, format('select id from public.rks_new_booking(%L::jsonb, %L::jsonb)', p_row || jsonb_build_object('mode', 'Sea FCL', 'commodity', 'GENERAL CARGO', 'hazmat_status', 'Non-Haz', 'sell_amount', 0), p_more), p_keep); end $$;

\echo
\echo == 1. IMPORT: from booking to closed ==
select flow.book('Chitra', 'New booking, import, 2 containers', 'imp', jsonb_build_object('booking_type', 'Import', 'customer_id', flow.val('party1'), 'customer_name', 'ZEPHYRA TRADING PRIVATE LIMITED', 'booking_party_id', flow.val('party1'),
  'origin', 'Shanghai', 'port_of_loading', 'Shanghai', 'destination', 'Nhava Sheva', 'fpod', 'Nhava Sheva', 'vessel_name', 'FLOW DAY VESSEL', 'vessel_id', flow.val('vessel'), 'voyage_id', flow.val('voyage'), 'voyage_no', 'V001E',
  'line_id', flow.val('line'), 'line_name', 'FLOW DAY LINE', 'agent_ref', flow.val('agent'), 'agent_name', 'FLOW DAY AGENT', 'mbl_freight_terms', 'Collect', 'hbl_freight_terms', 'Collect', 'free_days', 14),
  jsonb_build_object('containers', jsonb_build_array(jsonb_build_object('type', '40HC', 'no', flow.val('c1')), jsonb_build_object('type', '40HC', 'no', flow.val('c2'))), 'received_on', flow.val('d26'), 'note', 'Made by the flow test'));
select flow.look('It has its number, both containers and the voyage''s dates', $$select concat_ws(' ', ref ~ '^RKSF', number_of_containers, (select count(*) from public.ff_containers c where c.ff_shipment_id = s.id), public.rks_ist_date(pol_etd)) from public.ff_shipments s where id = '{imp}'$$, 't 2 2 {d24}');
select flow.refused('Sudarshan', 'make a booking', $$select id from public.rks_new_booking('{"booking_type":"Import","mode":"Sea FCL","mbl_freight_terms":"Prepaid","hbl_freight_terms":"Prepaid"}', '{}')$$, '%do not have access%');
select flow.does('Chitra', 'types the line booking no.', $$update public.ff_shipments set line_booking_no = 'FLOWLB0001' where id = '{imp}' returning line_booking_no$$, null, 'FLOWLB0001');
select flow.does('Chitra', 'types the HBL and MBL numbers and dates', $$update public.ff_shipments set hbl_no = 'FLOWHBL000001', mbl_no = 'FLOWMBL000001', hbl_date = '{d24}', mbl_date = '{d24}' where id = '{imp}' returning hbl_no$$);
select flow.does('Chitra', 'uploads the HBL', $$select public.add_ff_doc_file('{imp}', 'HBL', '{tenant}/{imp}/hbl.pdf', 'hbl.pdf', 1000, 'application/pdf')$$);
select flow.does('Dhananjay', 'uploads the MBL while Chitra is away', $$select public.add_ff_doc_file('{imp}', 'MBL', '{tenant}/{imp}/mbl.pdf', 'mbl.pdf', 1000, 'application/pdf')$$);
select flow.refused('Chitra', 'type a POD ETA before the sailing', $$select public.set_voyage_dates_seen('{voyage}', '{d25}', '{d24}', '{d28}', '{"pol_eta":"{d25}","pol_etd":"{d24}","pod_eta":"{d6}"}')$$, '%before POL ETD%');
select flow.does('Chitra', 'changes the vessel''s arrival', $$select public.set_voyage_dates_seen('{voyage}', '{d25}', '{d24}', '{d5}', '{"pol_eta":"{d25}","pol_etd":"{d24}","pod_eta":"{d6}"}')$$);
select flow.look('The booking follows its vessel', $$select public.rks_ist_date(pod_eta)::text from public.ff_shipments where id = '{imp}'$$, '{d5}');
select flow.refused('Chitra', 'save over dates somebody changed meanwhile', $$select public.set_voyage_dates_seen('{voyage}', '{d25}', '{d24}', '{d4}', '{"pol_eta":"{d25}","pol_etd":"{d24}","pod_eta":"{d6}"}')$$, 'Someone changed this voyage%');
select flow.does('Seema', 'enters sell and buy', $$select public.save_agent_rates('{imp}', '[{"container_type":"40HC","currency":"USD","sell_rate":1000,"buy_rate":900,"rebate_rate":50,"line_paid_rate":950}]', null)$$);
select flow.refused('Sudarshan', 'enter rates', $$select public.save_agent_rates('{imp}', '[]', null)$$, 'Only an Admin%');

\echo -- the freight proforma
select flow.does('Sudarshan', 'makes the freight proforma', flow.invoice('imp', 'party1', 'freight', jsonb_build_array(flow.line('freight_item', 'OCEAN FREIGHT', 2, 90000, 5))), 'fr');
select flow.refused('Sudarshan', 'use a charge that is not in the list', flow.invoice('imp', 'party1', 'local', '[{"particulars":"SOMETHING NEW","qty":1,"rate":10,"currency":"INR","ex_rate":1,"gst_rate":18}]'), '%not in the Invoice items list%');
select flow.does('Sudarshan', 'sends it for approval though it differs from the booking, without a reason (4020)', $$select public.rks_invoice_approval_send('{fr}', 'Proforma', null)$$);
select flow.refused('Sudarshan', 'change it while it is with the approvers', flow.invoice('imp', 'party1', 'freight', jsonb_build_array(flow.line('freight_item', 'OCEAN FREIGHT', 2, 91000, 5)), jsonb_build_object('id', flow.val('fr'))), '%Take back first%');
select flow.refused('Capt', 'give the final yes before the two checkers', flow.approve('fr'), '%have approved%');
select flow.does('Siddharth', 'approves', flow.approve('fr'), null, '%"result": "next"%');
select flow.does('Seema', 'approves', flow.approve('fr'), null, '%"result": "next"%');
select flow.does('Capt', 'gives the final yes', flow.approve('fr'), null, '%"result": "approved"%');
select flow.refused('Sudarshan', 'make the tax invoice before it is paid', $$select public.create_tax_invoice('{fr}')$$, '%Payment pending%');
\echo -- and once more after Take back, with Capt. Khurana away: Siddharth gives the final yes
select flow.does('Sudarshan', 'takes the approved proforma back', format('select public.rks_invoice_approval_take_back(%L)', flow.request('fr')));
select flow.does('Sudarshan', 'corrects it', flow.invoice('imp', 'party1', 'freight', jsonb_build_array(flow.line('freight_item', 'OCEAN FREIGHT', 2, 92000, 5)), jsonb_build_object('id', flow.val('fr'))));
select flow.does('Sudarshan', 'sends it again', $$select public.rks_invoice_approval_send('{fr}', 'Proforma', 'Rate agreed in rupees by phone')$$);
select flow.does('Siddharth', 'marks Capt. Khurana as away', $$select public.rks_approver_settings_set((public.rks_approver_settings() || jsonb_build_object('away', true, 'until', '{n5}')))$$);
select flow.does('Seema', 'approves', flow.approve('fr'), null, '%"result": "next"%');
select flow.does('Siddharth', 'approves, and it is final', flow.approve('fr'), null, '%"result": "approved"%');
select flow.does('Siddharth', 'marks Capt. Khurana as back', $$select public.rks_approver_settings_set((public.rks_approver_settings() || jsonb_build_object('away', false)))$$);

\echo -- paid by a UTR typed by hand
select flow.keep('fr_total', flow.total('fr')::text)\g /dev/null
select flow.refused('Chitra', 'record a payment', flow.pay('fr', 1000, 0, 'FLOWUTR0000000001'), 'Only Finance and Admin%');
select flow.refused('Sudarshan', 'take off TDS that fits no rate', flow.pay('fr', flow.total('fr') - 9000, 9000, 'FLOWUTR0000000001'), '%does not fit%Only an admin%');
select flow.refused('Sudarshan', 'record a payment without the advice', $$select public.record_receipt('{fr}', '{today}', 100, 'Bank transfer', 'FLOWUTR0000000001', 0, '', null, null, null)$$, '%payment advice%');
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, payee, reference, description)
select flow.val('tenant')::uuid, 'FLOW-TXN-1', 'FLOW', flow.val('today')::date, flow.total('fr') - 3680.4, 'in', 'uncategorized', 'ZEPHYRA TRADING PRIVATE LIMITED', 'FLOWUTR0000000001', 'NEFT ZEPHYRA TRADING';
select flow.refused('Sudarshan', 'record more than the bank shows for that UTR', flow.pay('fr', flow.total('fr'), 0, 'FLOWUTR0000000001'), 'The bank shows only%');
select flow.does('Sudarshan', 'records it: UTR typed, 2% TDS, 40 paise short', flow.pay('fr', flow.total('fr') - 3680.4, 3680, 'FLOWUTR0000000001'), null, '%"paid": true%');
select flow.look('The 40 paise are kept as round-off, not as TDS', $$select round_off || ' ' || tds_amount from public.invoice_receipts where invoice_id = '{fr}'$$, '0.40 3680.00');
select flow.refused('Sudarshan', 'be paid the same again', flow.pay('fr', 10, 0, 'FLOWUTR0000000009'), '%more than the balance due (0.00)%');
select flow.does('Sudarshan', 'makes the tax invoice', $$select public.create_tax_invoice('{fr}')$$);
select flow.look('It is a Paid tax invoice', $$select concat_ws(' ', doc_kind, status, erp_ref ~ '^RKS[0-9]+$') from public.invoices where id = '{fr}'$$, 'Tax Invoice Paid t');
select flow.does('Sudarshan', 'starts Link to Zoho', $$select public.zoho_begin_push('{fr}')$$, null, '%"mode": "create"%');
select flow.zoho('fr');

\echo -- the DO: refused, then passed
select flow.does('Chitra', 'uploads the DO', $$select public.add_ff_doc_file('{imp}', 'DO', '{tenant}/{imp}/do.pdf', 'do.pdf', 1000, 'application/pdf')$$);
select flow.refused('Chitra', 'release the DO without the local invoice', flow.tick('imp', 'imp_do_release_cha', flow.val('today')), 'DO not released. The local invoice is not made yet. Only an Admin can release it now, with a reason.');
select flow.does('Sudarshan', 'makes the local proforma', flow.invoice('imp', 'party1', 'local', jsonb_build_array(flow.line('local_item', 'IMPORT LOCAL CHARGES', 2, 25000, 18))), 'lo');
select flow.refused('Chitra', 'release the DO while the local one is unpaid', flow.tick('imp', 'imp_do_release_cha', flow.val('today')), 'DO not released. Payment is still pending on PF%');
select flow.refused('Dhananjay', 'mark the DO release as not applicable', format('select public.skip_ff_step(%L, %L, %L)', flow.val('imp'), flow.step('imp_do_release_cha'), 'not needed here'), '%');
select flow.refused('Siddharth', 'release it with a short reason', flow.tick('imp', 'imp_do_release_cha', flow.val('today'), 'ok'), '%10 letters or more%');
select flow.does('Sudarshan', 'sends the local proforma', $$select public.rks_invoice_approval_send('{lo}', 'Proforma', 'Checked against the line''s bill')$$);
select flow.does('Capt', 'says yes ahead of the checkers', format('select public.rks_invoice_pre_approve(%L, true, null, null)', flow.request('lo')));
select flow.does('Seema', 'approves', flow.approve('lo'));
select flow.does('Siddharth', 'approves, and Capt. Khurana''s yes counts', flow.approve('lo'), null, '%"result": "approved"%');
\echo -- paid by a bank match, from a sister company
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, payee, reference, description)
select flow.val('tenant')::uuid, 'FLOW-TXN-2', 'FLOW', flow.val('today')::date, flow.total('lo'), 'in', 'uncategorized', 'ANOTHER NAME LLP', 'FLOWUTR0000000002', 'NEFT ANOTHER NAME LLP';
select flow.refused('Sudarshan', 'match money from another payer without a reason', format('select public.bank_record_receipt(%L, %L, %s, null, null, null, 0, null, null, null)', 'FLOW-TXN-2', flow.val('lo'), flow.total('lo')), 'This money came from ANOTHER NAME LLP%Say why%');
select flow.does('Sudarshan', 'matches it with the reason', format('select public.pay_with_reason(%L, %L::jsonb, %L)', 'bank_record_receipt', jsonb_build_object('p_txn', 'FLOW-TXN-2', 'p_invoice', flow.val('lo'), 'p_amount', flow.total('lo'), 'p_tds', 0), 'Sister company paid'), null, '%"paid": true%');
select flow.does('Sudarshan', 'makes the tax invoice', $$select public.create_tax_invoice('{lo}')$$);
select flow.does('Sudarshan', 'starts Link to Zoho', $$select public.zoho_begin_push('{lo}')$$);
select flow.zoho('lo');
\echo -- an additional local invoice, partly taken back by a credit note
select flow.does('Sudarshan', 'makes the additional local proforma', flow.invoice('imp', 'party1', 'additional_local', jsonb_build_array(flow.line('local_item', 'IMPORT LOCAL CHARGES', 1, 10000, 18))), 'ad');
select flow.does('Sudarshan', 'sends it', $$select public.rks_invoice_approval_send('{ad}', 'Proforma', 'Extra charge billed by the line')$$);
select flow.does('Siddharth', 'approves', flow.approve('ad')); select flow.does('Seema', 'approves', flow.approve('ad')); select flow.does('Capt', 'gives the final yes', flow.approve('ad'), null, '%"result": "approved"%');
select flow.does('Sudarshan', 'records it paid, no TDS', flow.pay('ad', 11800, 0, 'FLOWUTR0000000003'), null, '%"paid": true%');
select flow.does('Sudarshan', 'makes the tax invoice', $$select public.create_tax_invoice('{ad}')$$);
select flow.zoho('ad');
select flow.does('Siddharth', 'voids the payment: the cheque came back', $$select public.void_receipt((select id from public.invoice_receipts where invoice_id = '{ad}' and voided_at is null), 'Returned by the bank')$$);
select flow.look('The invoice is open again', $$select status || ' ' || coalesce(paid_at::text, 'not paid') from public.invoices where id = '{ad}'$$, 'Zoho synced not paid');
select flow.does('Sudarshan', 'makes a credit note of 1,180', format('select public.save_invoice(%L::jsonb)', jsonb_build_object('doc_type', 'credit_note', 'against_invoice_id', flow.val('ad'), 'ff_shipment_id', flow.val('imp'), 'party_id', flow.val('party1'), 'currency', 'INR', 'invoice_date', flow.val('today'), 'lines', jsonb_build_array(flow.line('local_item', 'IMPORT LOCAL CHARGES', 1, 1000, 18)))), 'cn');
select flow.does('Sudarshan', 'gives its reason', $$select public.set_note_reason('{cn}', 'Rate correction', 'Agreed with the customer')$$);
select flow.does('Sudarshan', 'issues it, no approval asked', $$select public.create_tax_invoice('{cn}')$$);
select flow.refused('Sudarshan', 'be paid more than what is left after the credit note', flow.pay('ad', 11800, 0, 'FLOWUTR0000000004'), '%more than the balance due (10620.00)%');
select flow.does('Sudarshan', 'records the rest, 60 paise short', flow.pay('ad', 10619.4, 0, 'FLOWUTR0000000004'), null, '%"paid": true%');
select flow.look('Paid everywhere: invoice, balance, booking, Receivables, customer check', $$select concat_ws(' ', (select status from public.invoices where id = '{ad}'), public._invoice_balance('{ad}'), public._note_adjust('{ad}') + 11800 - public._invoice_settled('{ad}'))$$, 'Paid 0.00 0.00');
select flow.does('Siddharth', 'sees nothing open in Receivables or on the ledger', $$select concat_ws(' ', (select count(*) from public.receivables_ageing() where party_id = '{party1}'), (select count(*) from public.fin_staff_ar('open', null, null) where party like 'ZEPHYRA%'), trim_scale((public.rks_customer_check('{party1}') ->> 'outstanding')::numeric),
   (select coalesce(sum((d ->> 'open_amount')::numeric), 0) from jsonb_array_elements(public.party_ledger('{party1}') -> 'docs') d), (select pay_status from public.rks_booking_pay_status(array['{imp}'::uuid])), (public.ff_payment_summary('{imp}') ->> 'state'), (select count(*) from public.rks_invoice_report() where party_id = '{party1}' and balance > 0),
   (select coalesce(sum((i ->> 'open')::numeric), 0) from jsonb_array_elements(public.md_company_report() -> 'invoices') i where i ->> 'party' like 'ZEPHYRA%'))$$, null, '0 0 0 0.00 Paid paid 0 0.00');
select flow.refused('Chitra', 'release the DO on a credit note alone', flow.tick('imp', 'imp_do_release_cha', flow.val('today')), 'DO not released. An Admin has to say yes to the credit note first: CN%');
select flow.refused('Sudarshan', 'say that yes himself', $$select public.rks_credit_note_say_yes('{cn}')$$, 'Only an Admin%');
select flow.does('Capt', 'finds the credit note waiting', $$select jsonb_array_length(public.rks_credit_notes_for_do()) from (select 1) x where public.rks_credit_notes_for_do()::text like '%{cn}%'$$, null, '%');
select flow.does('Siddharth', 'says yes to the credit note', $$select public.rks_credit_note_say_yes('{cn}')$$, null, '%now counts for the DO%');
select flow.does('Chitra', 'marks the DO received', flow.tick('imp', 'imp_do_received', flow.val('d1')) || $$ from (select 1) x where not exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = '{imp}' and step_id = '$$ || flow.step('imp_do_received') || $$' and unticked_at is null)$$);
select flow.does('Chitra', 'releases the DO', flow.tick('imp', 'imp_do_release_cha', flow.val('today')));

\echo -- the containers
select flow.refused('Sudarshan', 'change container dates', flow.boxes('imp', 'discharged_on', flow.val('d5')), '%do not have access to change container dates%');
select flow.refused('Dhananjay', 'type an arrival before the sailing', flow.boxes('imp', 'discharged_on', flow.val('d26')), '%before the vessel sailed%');
select flow.does('Dhananjay', 'types the arrival of both', flow.boxes('imp', 'discharged_on', flow.val('d5')), null, '2');
select flow.does('Chitra', 'types Port in and Port out', flow.boxes('imp', 'port_in_on', flow.val('d5'))); select flow.does('Chitra', 'types Port out', flow.boxes('imp', 'port_out_on', flow.val('d4')));
select flow.refused('Dhananjay', 'type an empty return before Port out', flow.boxes('imp', 'empty_dropoff_on', flow.val('d5')), 'Empty return on FLOU% is %, before Port out%');
select flow.does('Dhananjay', 'reads the last day: arrival day is day 1', $$select public.ff_free_days('{imp}') ->> 'ends_on'$$, null, '{n8}');
select flow.does('Dhananjay', 'types the DO''s last day for the containers', $$select public.container_return_dates('{imp}', '[{"no":"{c1}","valid":"{n6}"},{"no":"{c2}","valid":"{n6}"}]')$$, null, '2');
select flow.does('Dhananjay', 'the DO''s date wins', $$select public.ff_free_days('{imp}') ->> 'ends_on'$$, null, '{n6}');
select flow.keep('box', (select id::text from public.ff_containers where ff_shipment_id = flow.val('imp')::uuid and container_no = flow.val('c1')))\g /dev/null
select flow.does('Dhananjay', 'changes the seal and the weight', $$update public.ff_containers set seal_no = 'FLOW123', gross_weight_kg = '21000' where id = '{box}' returning seal_no$$, null, 'FLOW123');
select flow.does('Dhananjay', 'marks damage', $$select public.set_ff_container_mnr('{imp}', '{box}', '{"damage": true}')$$);
select flow.refused('Dhananjay', 'settle a repair without its invoice', $$select public.set_ff_container_repair('{imp}', '{box}', '{"status":"settled"}')$$, 'Enter the repair invoice number and the cost first%');
select flow.does('Dhananjay', 'settles the repair', $$select public.set_ff_container_repair('{imp}', '{box}', '{"status":"settled","damage_cost":2500,"invoice_no":"FLOWREP1","charge_to":"customer"}')$$);
select flow.refused('Dhananjay', 'delete a container without a reason', $$delete from public.ff_containers where id = '{box}' returning id$$, 'This is removed with a reason%');
select flow.refused('Dhananjay', 'move a container to another booking', $$update public.ff_containers set ff_shipment_id = (select id from public.ff_shipments where tenant_id = '{tenant}' and id <> '{imp}' and closed_at is null and deleted_at is null limit 1) where id = '{box}' returning id$$, 'Only an Admin can%');
select flow.refused('Chitra', 'delete a container without a reason', $$delete from public.ff_containers where id = '{box}' returning id$$, 'This is removed with a reason%');
select flow.look('Nothing closes while the empties are out', $$select public.rks_booking_upkeep() is not null and closed_at is null from public.ff_shipments where id = '{imp}'$$, 'true');
select flow.does('Dhananjay', 'types the empties back', flow.boxes('imp', 'empty_dropoff_on', flow.val('d1')), null, '2');

\echo -- it closes by itself, and an admin opens it again
select public.rks_booking_upkeep()\g /dev/null
select flow.look('Closed by the ERP', $$select closed_by from public.ff_shipments where id = '{imp}'$$, 'the ERP (finished)');
select flow.refused('Chitra', 'change a closed booking', $$update public.ff_shipments set remark = 'x' where id = '{imp}' returning id$$, '%closed%Admin%');
select flow.refused('Chitra', 'open it again', $$select public.request_booking_reopen('{imp}', 'A date is wrong', null)$$, '%Only an Admin%');
select flow.does('Siddharth', 'opens it again', $$select public.request_booking_reopen('{imp}', 'A date is wrong', null)$$, null, 'reopened');
select flow.does('Chitra', 'can change it now', $$update public.ff_shipments set remark = 'corrected' where id = '{imp}' returning remark$$, null, 'corrected');
select public.rks_booking_upkeep()\g /dev/null
select flow.look('The ERP leaves it open', $$select reopen_until::text from public.ff_shipments where id = '{imp}'$$, 'infinity');

\echo -- the customer's own portal says the same
do $x$ declare u uuid := gen_random_uuid(); begin
  insert into auth.users (id, email, aud, role) values (u, 'flow.customer@example.invalid', 'authenticated', 'authenticated');
  insert into public.profiles (id, name, email, role, status, tenant_id) values (u, 'Flow Customer', 'flow.customer@example.invalid', 'customer', 'Active', flow.val('tenant')::uuid) on conflict (id) do update set name = excluded.name, tenant_id = excluded.tenant_id, role = 'customer', status = 'Active';
  insert into public.portal_accounts (user_id, tenant_id, kind, party_id) values (u, flow.val('tenant')::uuid, 'customer', flow.val('party1')::uuid);
  insert into flow.people values ('Customer', u, 'Flow Customer');
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set published_to_portal = true where party_id = flow.val('party1')::uuid and locked_at is not null;
end $x$;
select flow.does('Customer', 'sees every invoice as paid', $$select concat_ws(' ', count(*), count(paid_at)) from public.rks_portal_invoices() where doc_kind = 'Tax Invoice'$$, null, '3 3');
-- 26 Dec, the owner: no RKS customer gets the statement for now (3735). That the account ends at zero is read from our own ledger instead.
select flow.does('Customer', 'gets no statement', $$select coalesce(public.rks_portal_statement(null, null)::text, 'none') || ' ' || (select count(*) from public.account_statement('{party1}'))$$, null, 'none 0');
select flow.does('Siddharth', 'the customer''s account ends at zero', $$select round(sum(case when r ->> 'kind' in ('Sales invoice', 'Debit note') then 1 else -1 end * (r ->> 'amount_inr')::numeric), 2) from jsonb_array_elements(public.party_ledger('{party1}') -> 'docs') r where r ->> 'kind' in ('Sales invoice', 'Debit note', 'Credit note', 'Receipt')$$, null, '0.00');
select flow.refused('Customer', 'say yes to a credit note', $$select public.rks_credit_note_say_yes('{cn}')$$, 'Only an Admin%');
\echo -- a debit note is owed until it is paid, and only once; a credit note that is deleted opens its invoice again
select flow.does('Sudarshan', 'makes a debit note of 1,180', format('select public.save_invoice(%L::jsonb)', jsonb_build_object('doc_type', 'debit_note', 'against_invoice_id', flow.val('lo'), 'ff_shipment_id', flow.val('imp'), 'party_id', flow.val('party1'), 'currency', 'INR', 'invoice_date', flow.val('today'), 'lines', jsonb_build_array(flow.line('local_item', 'IMPORT LOCAL CHARGES', 1, 1000, 18)))), 'dn');
select flow.does('Sudarshan', 'gives its reason', $$select public.set_note_reason('{dn}', 'Extra charge', 'Agreed with the customer')$$);
select flow.does('Sudarshan', 'issues it', $$select public.create_tax_invoice('{dn}')$$);
select flow.look('It is owed', $$select 'adds ' || public._note_adjust('{lo}') || ', open ' || public._invoice_balance('{dn}')$$, 'adds 1180.00, open 1180.00');
select flow.does('Sudarshan', 'records it paid', flow.pay('dn', 1180, 0, 'FLOWUTR0000000007'), null, '%"paid": true%');
select flow.look('It is not asked for a second time', $$select 'adds ' || public._note_adjust('{lo}') || ', open ' || public._invoice_balance('{dn}')$$, 'adds 0.00, open 0.00');
select flow.does('Siddharth', 'deletes the credit note', $$select public.rks_admin_delete_invoice('{cn}', 'Made by mistake')$$);
select flow.look('Its invoice is open again by that amount', $$select status || ' ' || public._invoice_balance('{ad}') from public.invoices where id = '{ad}'$$, 'Zoho synced 1180.00');

\echo
\echo == 2. ICD IMPORT: Prepaid on the HBL, each container counts from its own arrival ==
select flow.book('Chitra', 'New booking, import to an ICD, numbers not known yet', 'icd', jsonb_build_object('booking_type', 'Import', 'customer_id', flow.val('party2'), 'customer_name', 'QUILLOTA TRADING PRIVATE LIMITED', 'booking_party_id', flow.val('party2'),
  'origin', 'Shanghai', 'port_of_loading', 'Shanghai', 'destination', 'Nhava Sheva', 'fpod', 'ICD TUMB', 'vessel_name', 'FLOW DAY VESSEL', 'vessel_id', flow.val('vessel'), 'voyage_id', flow.val('voyage'), 'voyage_no', 'V001E',
  'line_id', flow.val('line'), 'line_name', 'FLOW DAY LINE', 'agent_ref', flow.val('agent'), 'agent_name', 'FLOW DAY AGENT', 'mbl_freight_terms', 'Prepaid', 'hbl_freight_terms', 'Prepaid', 'free_days', 14),
  jsonb_build_object('containers', '[{"type":"20GP"},{"type":"20GP"}]'::jsonb, 'received_on', flow.val('d26')));
select flow.does('Siddharth', 'an older booking: its MBL terms were never filled', $$update public.ff_shipments set mbl_freight_terms = null where id = '{icd}' returning 1$$);
select flow.keep('i1', (select id::text from public.ff_containers where ff_shipment_id = flow.val('icd')::uuid order by id limit 1)), flow.keep('i2', (select id::text from public.ff_containers where ff_shipment_id = flow.val('icd')::uuid order by id desc limit 1))\g /dev/null
select flow.refused('Dhananjay', 'move a container with no number to another booking', $$update public.ff_containers set ff_shipment_id = '{imp}' where id = '{i1}' returning id$$, 'Only an Admin can move a container%');
select flow.does('Chitra', 'types the container numbers', $$with u as (update public.ff_containers set container_no = case id when '{i1}' then '{c3}' else '{c4}' end where id in ('{i1}', '{i2}') returning 1) select count(*) from u$$, null, '2');
select flow.look('Its Lifecycle has no job order; the import to a CFS has it', $$select string_agg(b.k || ' ' || (select count(*) from public.ff_steps_raw(b.id) x where x.code = 'imp_job_order'), ', ' order by b.k) from (values ('cfs', '{imp}'::uuid), ('icd', '{icd}'::uuid)) b(k, id)$$, 'cfs 1, icd 0');
select flow.refused('Chitra', 'tick the job order on it', flow.tick('icd', 'imp_job_order', flow.val('today')), 'That step is not on this booking''s list.');
select flow.does('Chitra', 'types line booking no., HBL and MBL', $$update public.ff_shipments set line_booking_no = 'FLOWLB0002', hbl_no = 'FLOWHBL000002', mbl_no = 'FLOWMBL000002' where id = '{icd}' returning hbl_no$$);
select flow.does('Dhananjay', 'types Port in of both', flow.boxes('icd', 'discharged_on', flow.val('d5')), null, '2');
select flow.does('Dhananjay', 'reads no last day yet: nothing is at the ICD', $$select coalesce(public.ff_free_days('{icd}') ->> 'ends_on', 'none')$$, null, 'none');
select flow.does('Dhananjay', 'types Port out', flow.boxes('icd', 'port_out_on', flow.val('d5')));
select flow.refused('Dhananjay', 'type an ICD arrival before Port out', $$select public.set_ff_container_dates('{icd}', 'fpod_in_on', '[{"id":"{i1}","d":"{d6}"}]')$$, 'In at ICD TUMB on %, before Port out%');
select flow.does('Dhananjay', 'types each container''s own arrival at the ICD', $$select public.set_ff_container_dates('{icd}', 'fpod_in_on', '[{"id":"{i1}","d":"{d3}"},{"id":"{i2}","d":"{d1}"}]')$$, null, '2');
select flow.look('Each has its own last day', $$select string_agg(last_day::text, ' ' order by last_day) from public._container_days('{tenant}', false, '{icd}')$$, '{n10} {n12}');
select flow.does('Dhananjay', 'reads the earliest on the booking', $$select public.ff_free_days('{icd}') ->> 'ends_on'$$, null, '{n10}');
select flow.does('Chitra', 'types DO valid up to: the DO wins', $$update public.ff_shipments set do_valid_upto = '{n7}' where id = '{icd}' returning 1$$);
select flow.look('Both carry the DO''s day', $$select string_agg(distinct last_day::text, ' ') from public._container_days('{tenant}', false, '{icd}')$$, '{n7}');
select flow.refused('Chitra', 'release the DO', flow.tick('icd', 'imp_do_release_cha', flow.val('today')), 'DO not released. The local invoice is not made yet. There is no freight invoice, because the HBL says Prepaid. Only an Admin can release it now, with a reason.');
select flow.does('Chitra', 'makes the local proforma', flow.invoice('icd', 'party2', 'local', jsonb_build_array(flow.line('local_item', 'IMPORT LOCAL CHARGES', 2, 20000, 18))), 'ilo');
select flow.does('Chitra', 'sends it', $$select public.rks_invoice_approval_send('{ilo}', 'Proforma', 'Checked against the line''s bill')$$);
select flow.does('Siddharth', 'rejects it', format('select public.rks_invoice_approval_decide(%L, false, %L)', flow.request('ilo'), 'Add the extra charge'), null, '%rejected%');
select flow.does('Chitra', 'corrects it', flow.invoice('icd', 'party2', 'local', jsonb_build_array(flow.line('local_item', 'IMPORT LOCAL CHARGES', 2, 21000, 18)), jsonb_build_object('id', flow.val('ilo'))));
select flow.does('Chitra', 'sends it again', $$select public.rks_invoice_approval_send('{ilo}', 'Proforma', 'Checked against the line''s bill')$$);
select flow.does('Siddharth', 'approves', flow.approve('ilo')); select flow.does('Seema', 'approves', flow.approve('ilo')); select flow.does('Capt', 'gives the final yes', flow.approve('ilo'));
select flow.does('Sudarshan', 'makes the additional local proforma', flow.invoice('icd', 'party2', 'additional_local', jsonb_build_array(flow.line('local_item', 'IMPORT LOCAL CHARGES', 1, 5000, 18))), 'iad');
select flow.does('Sudarshan', 'sends it', $$select public.rks_invoice_approval_send('{iad}', 'Proforma', 'Extra charge billed by the line')$$);
select flow.does('Siddharth', 'approves', flow.approve('iad')); select flow.does('Seema', 'approves', flow.approve('iad')); select flow.does('Capt', 'gives the final yes', flow.approve('iad'));
insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, status, payee, reference, description)
select flow.val('tenant')::uuid, 'FLOW-TXN-3', 'FLOW', flow.val('today')::date, 55459.5, 'in', 'uncategorized', 'QUILLOTA TRADING PRIVATE LIMITED', 'FLOWUTR0000000005', 'RTGS QUILLOTA TRADING';
select flow.does('Sudarshan', 'matches one transfer to both, 50 paise short', format('select public.bank_match_many(%L, %L::jsonb)', 'FLOW-TXN-3', jsonb_build_array(jsonb_build_object('invoice_id', flow.val('ilo'), 'amount', 49560), jsonb_build_object('invoice_id', flow.val('iad'), 'amount', 5899.5))), null, '%"saved": 2%');
select flow.does('Sudarshan', 'makes the tax invoice', $$select public.create_tax_invoice('{ilo}')$$); select flow.does('Sudarshan', 'makes the other tax invoice', $$select public.create_tax_invoice('{iad}')$$);
select flow.zoho('ilo'); select flow.zoho('iad');
select flow.refused('Chitra', 'release the DO of a Prepaid booking, all paid', flow.tick('icd', 'imp_do_release_cha', flow.val('today')), 'DO not released. There is no freight invoice, because the HBL says Prepaid. Only an Admin can release it now, with a reason.');
select flow.refused('Capt', 'pass it without a reason', flow.tick('icd', 'imp_do_release_cha', flow.val('today')), 'DO not released. There is no freight invoice, because the HBL says Prepaid. Give a reason of 10 letters or more to release it anyway.');
select flow.does('Capt', 'passes it with a reason', flow.tick('icd', 'imp_do_release_cha', flow.val('today'), 'Freight was paid at Shanghai, checked with the agent'));
select flow.does('Chitra', 'reads that reason in the History', $$select after ~ '[.] Released without full payment: Freight was paid at Shanghai' from public.rks_booking_history_detail('{icd}') where what ilike 'DO release%' limit 1$$, null, 'true');
select flow.does('Dhananjay', 'types Out of the ICD', flow.boxes('icd', 'fpod_out_on', flow.val('d1'))); select flow.does('Dhananjay', 'types the empties back', flow.boxes('icd', 'empty_dropoff_on', flow.val('today')), null, '2');
select public.rks_booking_upkeep()\g /dev/null
select flow.look('Closed by the ERP, no job order asked', $$select closed_by from public.ff_shipments where id = '{icd}'$$, 'the ERP (finished)');
select flow.book('Chitra', 'uses the same container on a new booking after that', 'again', jsonb_build_object('booking_type', 'Import', 'customer_id', flow.val('party2'), 'customer_name', 'QUILLOTA TRADING PRIVATE LIMITED', 'booking_party_id', flow.val('party2'),
  'origin', 'Shanghai', 'port_of_loading', 'Shanghai', 'destination', 'Nhava Sheva', 'fpod', 'Nhava Sheva'), jsonb_build_object('containers', jsonb_build_array(jsonb_build_object('type', '20GP', 'no', flow.val('c3')))));

\echo
\echo == 3. EXPORT ==
select flow.refused('Chitra', 'a new booking without its HBL freight terms', $$select id from public.rks_new_booking('{"mode":"Sea FCL","booking_type":"Export","mbl_freight_terms":"Prepaid"}'::jsonb, '{}'::jsonb)$$, 'Choose the HBL freight terms%');
select flow.book('Chitra', 'New booking, export, 1 container', 'exp', jsonb_build_object('booking_type', 'Export', 'customer_id', flow.val('party1'), 'customer_name', 'ZEPHYRA TRADING PRIVATE LIMITED', 'booking_party_id', flow.val('party1'),
  'origin', 'Nhava Sheva', 'port_of_loading', 'Nhava Sheva', 'destination', 'Shanghai', 'fpod', 'Shanghai', 'vessel_name', 'FLOW DAY VESSEL', 'vessel_id', flow.val('vessel'), 'voyage_id', flow.val('voyage_x'), 'voyage_no', 'V002W',
  'line_id', flow.val('line'), 'line_name', 'FLOW DAY LINE', 'agent_ref', flow.val('agent'), 'agent_name', 'FLOW DAY AGENT', 'mbl_freight_terms', 'Prepaid', 'hbl_freight_terms', 'Prepaid'),
  jsonb_build_object('containers', jsonb_build_array(jsonb_build_object('type', '40HC', 'no', flow.val('c5'))), 'received_on', flow.val('d4'), 'cutoff', flow.val('n2') || 'T23:59:00+05:30'));
select flow.does('Chitra', 'types the line booking no.', $$update public.ff_shipments set line_booking_no = 'FLOWLB0003' where id = '{exp}' returning 1$$);
select flow.does('Dhananjay', 'types empty pickup', flow.boxes('exp', 'empty_pickup_on', flow.val('d3')), null, '1');
select flow.refused('Dhananjay', 'put a container of another open booking on it', $$update public.ff_containers set container_no = '{c3}' where ff_shipment_id = '{exp}' returning id$$, '%already on the%booking%');
select flow.refused('Dhananjay', 'type the stuffing before the pickup', flow.boxes('exp', 'stuffed_on', flow.val('d4')), 'Stuffed on %, before Empty picked up%');
select flow.does('Dhananjay', 'types stuffing', flow.boxes('exp', 'stuffed_on', flow.val('d2'))); select flow.does('Chitra', 'types gate in', flow.boxes('exp', 'gate_in_on', flow.val('d1')));
select flow.does('Chitra', 'uploads the MBL', $$select public.add_ff_doc_file('{exp}', 'MBL', '{tenant}/{exp}/mbl.pdf', 'mbl.pdf', 1000, 'application/pdf')$$);
select flow.does('Chitra', 'types HBL and MBL', $$update public.ff_shipments set hbl_no = 'FLOWHBL000003', mbl_no = 'FLOWMBL000003' where id = '{exp}' returning 1$$);
select flow.does('Chitra', 'sees it not sailed yet', $$select stage_no from public.rks_booking_stages(array['{exp}'::uuid])$$, null, '0');
select flow.does('Chitra', 'the vessel sailed early: ETD is yesterday', $$select public.set_voyage_dates('{voyage_x}', '{d2}', '{d1}', '{n18}')$$);
select flow.does('Chitra', 'sees it Sailed by itself', $$select stage from public.rks_booking_stages(array['{exp}'::uuid])$$, null, 'Sailed%');
select flow.does('Chitra', 'moves the ETD ahead again', $$select public.set_voyage_dates('{voyage_x}', '{n1}', '{n2}', '{n18}')$$);
select flow.does('Chitra', 'sees it back', $$select stage_no from public.rks_booking_stages(array['{exp}'::uuid])$$, null, '0');
select flow.does('Chitra', 'puts yesterday back', $$select public.set_voyage_dates('{voyage_x}', '{d2}', '{d1}', '{n18}')$$);
select flow.does('Sudarshan', 'makes one proforma for freight and terminal handling', flow.invoice('exp', 'party1', 'freight', jsonb_build_array(flow.line('freight_item', 'OCEAN FREIGHT', 1, 50000, 5), flow.line('thc_item', 'LOCAL TERMINAL HANDLING CHARGES', 1, 10000, 18))), 'ex');
select flow.does('Sudarshan', 'sends it', $$select public.rks_invoice_approval_send('{ex}', 'Proforma', 'Export freight and handling')$$);
select flow.does('Seema', 'approves', flow.approve('ex')); select flow.does('Siddharth', 'approves', flow.approve('ex')); select flow.does('Capt', 'gives the final yes', flow.approve('ex'));
select flow.does('Sudarshan', 'records it paid', flow.pay('ex', flow.total('ex'), 0, 'FLOWUTR0000000006'), null, '%"paid": true%');
select flow.does('Sudarshan', 'makes the tax invoice', $$select public.create_tax_invoice('{ex}')$$);
select public.rks_booking_upkeep()\g /dev/null
select flow.look('Open until the invoice is linked to Zoho', $$select closed_at is null from public.ff_shipments where id = '{exp}'$$, 'true');
select flow.zoho('ex');
select public.rks_booking_upkeep()\g /dev/null
select flow.look('Closed by the ERP', $$select closed_by from public.ff_shipments where id = '{exp}'$$, 'the ERP (finished)');

\echo
\echo == 4. SOA of the agent for the month ==
select flow.keep('month', date_trunc('month', flow.val('d26')::date)::date::text)\g /dev/null
select flow.refused('Sudarshan', 'open an SOA', $$select public.soa_open('{agent}', '{month}')$$, '%Admin%');
select flow.does('Seema', 'opens the month', $$select public.soa_open('{agent}', '{month}')$$, 'soa');
select flow.does('Seema', 'reads the rebate of the Collect booking', $$select public.rks_soa_sheet('{agent}', '{month}') -> 'sheet' -> 'totals' ->> 'to_invoice'$$, null, '100%');
select flow.refused('Siddharth', 'approve it without the balance brought forward', $$select public.soa_finalise('{soa}')$$, 'Type the previous balance%');
select flow.does('Siddharth', 'types the balance brought forward', $$select public.soa_set_opening('{soa}', 0)$$);
select flow.refused('Siddharth', 'approve it while a booking has no freight terms', $$select public.soa_finalise('{soa}')$$, 'Freight terms (Collect or Prepaid) are not set on RKSF%');
select flow.does('Siddharth', 'fills them on the closed booking', $$update public.ff_shipments set mbl_freight_terms = 'Prepaid' where id = '{icd}' returning 1$$);
select flow.does('Siddharth', 'approves the SOA', $$select public.soa_finalise('{soa}')$$, null, '100%');
select flow.does('Seema', 'marks it as sent', $$select public.soa_mark_sent('{soa}', 'By email')$$);
select flow.refused('Seema', 'close it without the payment paper', $$select public.soa_complete('{soa}')$$, 'Upload the payment receipt%');

