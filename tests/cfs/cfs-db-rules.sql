-- the rules of 3900 to 3902, each tried the wrong way and the right way; everything rolls back
begin;
create function pg_temp.no(q text, want text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL: went through: %', q;
exception when others then if sqlerrm like 'FAIL:%' then raise; end if; if sqlerrm not ilike '%' || want || '%' then raise exception 'FAIL: wrong refusal for "%": %', want, sqlerrm; end if; end $$;
create function pg_temp.miss(c uuid, d date default null) returns text language sql as $$ select array_to_string(missing, ', ') from public.cfs_out_check((select job_order_id from public.cfs_containers where id = c), d) where container_id = c $$;
do $$
declare t uuid := public.auth_tenant_id(); td date := (now() at time zone 'Asia/Kolkata')::date; ops uuid := gen_random_uuid(); acc uuid := gen_random_uuid(); adm uuid := gen_random_uuid();
  cu uuid; cr uuid; dup uuid; jo uuid; a uuid; b uuid; d uuid; l1 uuid; l2 uuid; n uuid; n2 uuid; inv uuid; inv2 uuid; bk uuid; br uuid; vd uuid; bl uuid; x text; j2 uuid; e uuid; i int; other uuid; s0 text; r record;
  k_ops text := 'cfs.jo.view,cfs.jo.use,cfs.out.view,cfs.out.use,cfs.noc.view,cfs.noc.use,cfs.docs.use'; k_acc text := 'cfs.jo.view,cfs.invoices.view,cfs.invoices.use,cfs.bills.view,cfs.bills.use,cfs.masters.view,cfs.masters.use,cfs.approvals.use';
begin
  insert into public.profiles (id, name) values (ops, 'Ops person'), (acc, 'Accounts person'), (adm, 'Admin person');
  perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
  update public.cfs_charges set mandatory = false where tenant_id = t;
  insert into public.cfs_customers (tenant_id, zoho_id, name, gstin, state, payment_terms) values (t, 'T1', 'Sample Importer', '27AAAAA0000A1Z5', 'Maharashtra', 0) returning id into cu;
  insert into public.cfs_customers (tenant_id, zoho_id, name, payment_terms) values (t, 'T2', 'Sample Credit Importer', 15) returning id into cr;
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no, eta, status, delivery, packages, delivery_type) values (t, 'MSWC', cu, 'Sample Importer', 'BL1', td, 'ready', 'partial', 100, 'loaded') returning id into jo;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size) values (t, jo, 'ABCD1234567', '20GP') returning id into a;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size) values (t, jo, 'ABCD1234568', '20GP') returning id into b;
  perform set_config('t.uid', ops::text, true), set_config('t.admin', '', true), set_config('t.keys', k_ops, true);

  -- days
  perform pg_temp.no(format('insert into cfs_containers (tenant_id, job_order_id, container_no, cfs_out_date) values (%L, %L, %L, %L)', t, jo, 'ABCD1234569', td), 'no day out yet');
  perform pg_temp.no(format('update cfs_containers set port_in_date = %L where id = %L', td + 1, a), 'future');
  update public.cfs_containers set port_in_date = td - 12 where id in (a, b);
  perform pg_temp.no(format('update cfs_containers set cfs_in_date = %L where id = %L', td - 13, a), 'before port in');
  update public.cfs_containers set cfs_in_date = td - 10 where id in (a, b);
  x := pg_temp.miss(a);
  if x <> 'customs cleared, Bill of Entry, BL, duty paid, Out of Charge, Delivery Order, NOC, an invoice' then raise exception 'FAIL: first list: %', x; end if;
  update public.cfs_containers set customs_status = 'Cleared' where id in (a, b);
  update public.cfs_job_orders set doc_boe = true, doc_bl = true, doc_duty = true, doc_ooc = true, doc_do = true where id = jo;
  if pg_temp.miss(a) not like 'DO validity date, NOC%' then raise exception 'FAIL: DO without a validity: %', pg_temp.miss(a); end if;
  update public.cfs_job_orders set do_validity = td - 1 where id = jo;
  if pg_temp.miss(a) not like 'valid DO (it ended on %' then raise exception 'FAIL: DO ended: %', pg_temp.miss(a); end if;
  if pg_temp.miss(a, td - 1) like '%valid DO%' then raise exception 'FAIL: the DO was still valid on the day it left'; end if;
  update public.cfs_job_orders set do_validity = td + 3 where id = jo;

  -- lots and NOC: each box is on its own lot, and only its own NOC lets it go
  insert into public.cfs_lots (tenant_id, job_order_id, lot_no) values (t, jo, 1) returning id into l1;
  insert into public.cfs_lots (tenant_id, job_order_id, lot_no) values (t, jo, 2) returning id into l2;
  update public.cfs_containers set lot_id = l1 where id = a; update public.cfs_containers set lot_id = l2 where id = b;
  insert into public.cfs_noc (tenant_id, job_order_id, lot_id, noc_no) values (t, jo, l1, 'N1') returning id into n;
  insert into public.cfs_noc_rows (tenant_id, noc_id, container_id, sr, container_no) values (t, n, a, 1, 'ABCD1234567');
  if pg_temp.miss(a) <> 'an invoice' or pg_temp.miss(b) <> 'NOC, an invoice' then raise exception 'FAIL: NOC per lot: % / %', pg_temp.miss(a), pg_temp.miss(b); end if;
  perform pg_temp.no(format('update cfs_containers set lot_id = %L where id = %L', l2, a), 'named on a NOC');
  perform pg_temp.no(format('update cfs_noc set cancelled_at = now() where id = %L', n), 'reason');
  update public.cfs_noc set cancelled_at = now(), cancel_reason = 'Wrong lot' where id = n;
  if (select cancelled_by_name from public.cfs_noc where id = n) <> 'Ops person' then raise exception 'FAIL: who cancelled'; end if;
  perform pg_temp.no(format('update cfs_noc set noc_no = %L where id = %L', 'X', n), 'cancelled');
  if pg_temp.miss(a) <> 'NOC, an invoice' then raise exception 'FAIL: a cancelled NOC still counts'; end if;
  insert into public.cfs_noc (tenant_id, job_order_id, lot_id, noc_no) values (t, jo, l1, 'N2') returning id into n;
  insert into public.cfs_noc_rows (tenant_id, noc_id, container_id, sr, container_no) values (t, n, a, 1, 'ABCD1234567');
  insert into public.cfs_noc (tenant_id, job_order_id, lot_id, noc_no) values (t, jo, l2, 'N3') returning id into n2;
  insert into public.cfs_noc_rows (tenant_id, noc_id, container_id, sr, container_no) values (t, n2, b, 1, 'ABCD1234568');

  -- payment: the invoice of its own lot counts
  perform set_config('t.uid', acc::text, true), set_config('t.keys', k_acc, true);
  inv := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'invoice_no', 'T/1', 'customer_id', cu, 'job_order_id', jo, 'lot_id', l1), '[{"description":"Handling","charge_code":"handling","qty":1,"rate":1000}]', jsonb_build_array(jsonb_build_object('container_id', a, 'container_no', 'ABCD1234567')));
  if (select count(*) from public.cfs_invoice_containers where invoice_id = inv) <> 1 then raise exception 'FAIL: the containers of the invoice were not saved'; end if;
  if pg_temp.miss(a) <> 'payment (1 invoice not paid in full)' or pg_temp.miss(b) <> 'an invoice' then raise exception 'FAIL: payment per lot: % / %', pg_temp.miss(a), pg_temp.miss(b); end if;
  -- receipts
  s0 := format('insert into cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, tds_amount, advice_path, paid_how) values (%L, %L, ', t, inv);
  perform pg_temp.no(s0 || format('%L, %L, %L, 1180, 0, null, %L)', td, 'UPI', 'U1', 'full'), 'payment advice');
  perform pg_temp.no(s0 || format('%L, %L, null, 1180, 0, %L, %L)', td, 'UPI', 'x/a.pdf', 'full'), 'UTR');
  perform pg_temp.no(s0 || format('%L, %L, %L, 1180, 0, %L, %L)', td + 1, 'UPI', 'U1', 'x/a.pdf', 'full'), 'future');
  perform pg_temp.no(s0 || format('%L, %L, %L, 1160, 20, %L, %L)', td, 'UPI', 'U1', 'x/a.pdf', 'full'), 'no TDS');
  perform pg_temp.no(s0 || format('%L, %L, %L, 1190, 0, %L, %L)', td, 'UPI', 'U1', 'x/a.pdf', 'full'), 'more than is still due');
  perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
  -- bank lines come from Zoho after a good read; another company's read, a failed one and a line in dollars bring nothing
  insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, description, reference, currency) values (t, 'z1', 'A', td, 1160, 'in', 'NEFT SAMPLE', 'U1', 'INR'), (t, 'z2', 'A', td, 500, 'out', 'PAID', 'P1', 'INR'), (t, 'z3', 'A', td, 5, 'in', 'USD', '', 'USD');
  insert into public.zoho_bank_feed_runs (tenant_id) values (t) returning id into e;
  update public.zoho_bank_feed_runs set finished_at = now(), error = 'x' where id = e;
  if exists (select 1 from public.cfs_bank_txns) then raise exception 'FAIL: a failed read brought lines'; end if;
  insert into public.zoho_bank_feed_runs (tenant_id) values (t), (t); update public.zoho_bank_feed_runs set finished_at = now() where finished_at is null;
  if (select string_agg(narration || credit || '/' || debit, ' ' order by narration) from public.cfs_bank_txns) <> 'NEFT SAMPLE1160/0 PAID0/500' then raise exception 'FAIL: bank lines from Zoho'; end if;
  perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true);
  select id into bk from public.cfs_bank_free('in'); if bk is null or (select count(*) from public.cfs_bank_free('in')) <> 1 or (select count(*) from public.cfs_bank_free('out')) <> 1 then raise exception 'FAIL: free lines'; end if;
  insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, tds_amount, bank_txn_id, paid_how) values (t, inv, td, 'NEFT/RTGS', 'U1', 1160, 20, bk, 'tds') returning id into e;
  if (select match_status from public.cfs_bank_txns where id = bk) <> 'approved' or (select count(*) from public.cfs_bank_free('in')) <> 0 then raise exception 'FAIL: the bank line is not taken'; end if;
  if pg_temp.miss(a) <> '' then raise exception 'FAIL: paid, but still missing %', pg_temp.miss(a); end if;
  perform pg_temp.no(format('update cfs_receipts set amount = 1 where id = %L', e), 'never edited');
  perform pg_temp.no(format('update cfs_receipts set voided_at = now() where id = %L', e), 'reason');
  update public.cfs_receipts set voided_at = now(), void_reason = 'Wrong invoice' where id = e;
  if (select count(*) from public.cfs_bank_free('in')) <> 1 or (select paid_amount from public.cfs_invoices where id = inv) <> 0 then raise exception 'FAIL: a voided payment frees the line'; end if;
  insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, tds_amount, bank_txn_id, paid_how) values (t, inv, td, 'NEFT/RTGS', 'U1', 1160, 20, bk, 'tds');
  -- Zoho gives the line a new number (first both are there, then the old one goes): the payment stays on the line and nothing is free twice; an unpaid line that goes, goes
  insert into public.zoho_bank_txns (tenant_id, txn_id, account_id, date, amount, direction, description, reference) values (t, 'z9', 'A', td, 1160, 'in', 'Receipt', 'u-1'); perform public._cfs_bank_from_zoho(t);
  update public.zoho_bank_txns set removed_at = now() where txn_id in ('z1', 'z2'); perform public._cfs_bank_from_zoho(t);
  if (select string_agg(import_key, ' ') from public.cfs_bank_txns) <> 'zoho:z9' or (select id from public.cfs_bank_txns) <> bk or (select count(*) from public.cfs_bank_free('in')) <> 0 then raise exception 'FAIL: the bank line did not follow its new number'; end if;
  -- the TDS letter may come later; it is put on the payment, never taken off
  update public.cfs_receipts set tds_letter_path = 'x/letter.pdf' where invoice_id = inv and voided_at is null returning id into e;
  if (select tds_letter_at from public.cfs_receipts where id = e) is null then raise exception 'FAIL: the day of the TDS letter'; end if;
  perform pg_temp.no(format('update cfs_receipts set tds_letter_path = null where id = %L', e), 'letter');
  -- the second invoice cannot use the same line for more than it holds
  inv2 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'invoice_no', 'T/2', 'customer_id', cr, 'job_order_id', jo, 'lot_id', l2), '[{"description":"Handling","charge_code":"handling","qty":1,"rate":1000}]');
  perform pg_temp.no(format('insert into cfs_receipts (tenant_id, invoice_id, received_on, reference, amount, bank_txn_id) values (%L, %L, %L, %L, 100, %L)', t, inv2, td, 'U1', bk), 'does not cover');
  if pg_temp.miss(b) <> 'payment (1 invoice not paid in full)' then raise exception 'FAIL: payment first, also with credit days: %', pg_temp.miss(b); end if;
  update public.cfs_config set value = 'on' where tenant_id = t and key = 'out_credit_customers';
  if pg_temp.miss(b) <> '' then raise exception 'FAIL: a credit customer needs no payment: %', pg_temp.miss(b); end if;
  update public.cfs_config set value = 'off' where tenant_id = t and key = 'out_credit_customers';
  if pg_temp.miss(b) <> 'payment (1 invoice not paid in full)' then raise exception 'FAIL: credit switched off'; end if;
  update public.cfs_config set value = 'off' where tenant_id = t and key = 'out_payment_check';
  if pg_temp.miss(b) <> '' then raise exception 'FAIL: payment check switched off'; end if;
  update public.cfs_config set value = case key when 'out_payment_check' then 'on' else 'off' end where tenant_id = t and key in ('out_payment_check', 'out_credit_customers');

  -- out
  perform set_config('t.uid', ops::text, true), set_config('t.keys', k_ops, true);
  perform pg_temp.no(format('update cfs_containers set cfs_out_date = %L where id = %L', td + 1, a), 'future');
  perform pg_temp.no(format('update cfs_containers set cfs_out_date = %L where id = %L', td - 11, a), 'before CFS IN');
  perform pg_temp.no(format('update cfs_containers set cfs_out_date = %L where id = %L', td - 8, a), 'this far back');
  update public.cfs_job_orders set hold = true where id = jo;
  perform pg_temp.no(format('update cfs_containers set cfs_out_date = %L where id = %L', td, a), 'on hold');
  update public.cfs_job_orders set hold = false where id = jo;
  update public.cfs_containers set cfs_out_date = td - 2 where id = a;
  perform pg_temp.no(format('update cfs_containers set lot_id = null where id = %L', a), 'out already');
  perform pg_temp.no(format('update cfs_noc set cancelled_at = now(), cancel_reason = %L where id = %L', 'x', n), 'left already');
  perform pg_temp.no(format('update cfs_containers set cfs_out_date = %L, out_override_reason = %L where id = %L', td - 1, 'typo', a), 'Only an Admin');
  perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
  perform pg_temp.no(format('update cfs_containers set cfs_out_date = %L where id = %L', td - 1, a), 'reason');
  update public.cfs_containers set cfs_out_date = td - 1, out_override_reason = 'typo' where id = a;
  -- override with a reason, written down with what was missing
  update public.cfs_containers set customs_status = 'Pending' where id = b;
  perform pg_temp.no(format('update cfs_containers set cfs_out_date = %L where id = %L', td, b), 'customs cleared');
  update public.cfs_containers set cfs_out_date = td, out_override_reason = 'Customs letter seen' where id = b;
  if not exists (select 1 from public.cfs_jo_events where container_id = b and kind = 'override' and detail like '%customs cleared%' and by_name = 'Admin person') then raise exception 'FAIL: override not written down'; end if;

  -- cargo destuffed in the CFS leaves in lots without its box: every lot needs its NOC
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no, eta, status, delivery, delivery_type, doc_boe, doc_bl, doc_duty, doc_do, doc_ooc, do_validity) values (t, 'DRT', cr, 'Sample Credit Importer', 'BL2', td, 'ready', 'partial', 'destuff', true, true, true, true, true, td) returning id into j2;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, port_in_date, cfs_in_date, customs_status) values (t, j2, 'ABCD1234570', '40HC', td - 5, td - 4, 'Cleared') returning id into d;
  perform public.cfs_save_invoice(jsonb_build_object('partner_code', 'DRT', 'invoice_no', 'T/3', 'customer_id', cr, 'job_order_id', j2), '[{"description":"Handling","charge_code":"handling","qty":1,"rate":10}]');
  insert into public.cfs_lots (tenant_id, job_order_id, lot_no) values (t, j2, 1) returning id into l1; insert into public.cfs_lots (tenant_id, job_order_id, lot_no) values (t, j2, 2) returning id into l2;
  insert into public.cfs_noc (tenant_id, job_order_id, lot_id, noc_no) values (t, j2, l1, 'D1');
  if pg_temp.miss(d) <> 'NOC, payment (1 invoice not paid in full)' then raise exception 'FAIL: one lot is still without NOC: %', pg_temp.miss(d); end if;
  insert into public.cfs_noc (tenant_id, job_order_id, lot_id, noc_no) values (t, j2, l2, 'D2');
  if pg_temp.miss(d) <> 'payment (1 invoice not paid in full)' then raise exception 'FAIL: every lot has its NOC: %', pg_temp.miss(d); end if;
  -- the terminal lives on the vessel and voyage: job order to voyage to the other job order; the port's own name is not a terminal
  insert into public.cfs_vessels (tenant_id, name) values (t, 'SAMPLE STAR') returning id into e;
  insert into public.cfs_voyages (tenant_id, vessel_id, voyage) values (t, e, '01W') returning id into e;
  update public.cfs_job_orders set voyage_id = e, port_of_discharge = 'NHAVA SHEVA' where id = jo; update public.cfs_job_orders set voyage_id = e, port_of_discharge = null where id = j2;
  if (select terminal from public.cfs_voyages where id = e) is not null then raise exception 'FAIL: the port was taken for a terminal'; end if;
  update public.cfs_job_orders set port_of_discharge = 'GTI' where id = j2;
  if (select terminal from public.cfs_voyages where id = e) is distinct from 'GTI' or (select port_of_discharge from public.cfs_job_orders where id = jo) is distinct from 'GTI' then raise exception 'FAIL: the terminal did not reach the voyage and its job orders'; end if;
  update public.cfs_voyages set terminal = 'BMCT' where id = e;
  if (select count(*) from public.cfs_job_orders where voyage_id = e and port_of_discharge = 'BMCT') <> 2 then raise exception 'FAIL: the voyage did not reach its job orders'; end if;
  perform pg_temp.no(format('update cfs_containers set lot_id = %L where id = %L', (select id from public.cfs_lots where job_order_id = jo limit 1), d), 'another job order');

  -- empties, also on a closed job order; nothing else of it moves
  perform pg_temp.no(format('update cfs_containers set empty_date = %L where id = %L', td - 2, a), 'before CFS OUT');
  perform pg_temp.no(format('update cfs_containers set empty_date = %L where id = %L', td - 5, d), 'before CFS IN');
  update public.cfs_invoices set needs_refresh = false where id = inv; perform public.cfs_issue_invoice(inv);
  insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount) values (t, inv2, td, 'Cash', 'R1', 1180); perform public.cfs_issue_invoice(inv2);
  -- 3903: a proforma goes by its own number; the tax number comes when it is issued, once in the company
  perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', jsonb_build_object('partner_code', 'MSWC', 'customer_id', cr), '[{"description":"H","qty":1,"rate":10}]'), 'proforma number');
  inv2 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'DRT', 'proforma_no', 'PI/1', 'customer_id', cr), '[{"description":"H","qty":1,"rate":100}]');
  if (select invoice_no from public.cfs_invoices where id = inv2) <> 'PI/1' then raise exception 'FAIL: a draft goes by its proforma number'; end if;
  perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', jsonb_build_object('partner_code', 'DRT', 'proforma_no', 'pi/1', 'invoice_no', 'Z/9', 'customer_id', cr), '[{"description":"H","qty":1,"rate":10}]'), 'already used');
  perform pg_temp.no(format('select cfs_issue_invoice(%L, %L)', inv2, 'T/50'), 'paid in full');
  insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount) values (t, inv2, td, 'Cash', 'R2', 118);
  perform pg_temp.no(format('select cfs_issue_invoice(%L)', inv2), 'its own number');
  perform pg_temp.no(format('select cfs_issue_invoice(%L, %L)', inv2, 't/1'), 'already used');
  perform pg_temp.no(format('select cfs_issue_invoice(%L, %L)', inv2, 'FED/MSW26-27/0885'), '16 characters');
  perform pg_temp.no(format('select cfs_issue_invoice(%L, %L, %L)', inv2, 'T/50', td + 1), 'future');
  perform public.cfs_issue_invoice(inv2, 'T/50', td);
  select * into r from public.cfs_invoices where id = inv2; if r.invoice_no <> 'T/50' or r.proforma_no <> 'PI/1' or r.status <> 'issued' then raise exception 'FAIL: number at issue'; end if;
  -- a vendor's bill with its lines, before and after the job order is closed
  vd := public.cfs_save_bill(jsonb_build_object('bill_no', 'V/1', 'bill_date', td, 'vendor_name', 'Sample Transporter', 'job_order_id', jo), '[{"description":"Transport","qty":2,"rate":6000,"gst_rate":18}]');
  if (select count(*) from public.cfs_bill_lines where bill_id = vd) <> 1 or (select total from public.cfs_bills where id = vd) <> 14160 then raise exception 'FAIL: bill with lines'; end if;
  update public.cfs_job_orders set closed = true where id = jo;
  perform pg_temp.no(format('insert into cfs_bill_lines (tenant_id, bill_id, sr, description, qty, rate, amount) values (%L, %L, 9, %L, 1, 1, 1)', t, vd, 'x'), 'closed');
  perform pg_temp.no(format('insert into cfs_invoice_containers (tenant_id, invoice_id, sr, container_no) values (%L, %L, 9, %L)', t, inv, 'ABCD1234567'), 'closed');
  update public.cfs_containers set empty_date = td, empty_depot = 'Sample Depot', empty_ref = 'EIR1' where id = a;
  perform pg_temp.no(format('update cfs_containers set seal_no = %L where id = %L', 'x', a), 'closed');

  -- masters: branch on the invoice, merge takes everything along, remove cleans up, other company refused
  insert into public.cfs_party_branches (tenant_id, owner_table, owner_id, name, gstin, address, city, state) values (t, 'cfs_customers', cr, 'Gujarat', '24AAAAA0000A1Z5', 'Plot 1', 'Mundra', 'Gujarat') returning id into br;
  inv := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'invoice_no', 'T/9', 'customer_id', cr, 'branch_id', br, 'gst_mode', 'inter'), '[{"description":"Handling","charge_code":"handling","qty":1,"rate":10}]');
  select * into r from public.cfs_invoices where id = inv;
  if r.customer_gstin <> '24AAAAA0000A1Z5' or r.customer_address <> 'Plot 1, Mundra' or r.customer_state <> 'Gujarat' or r.branch_id <> br then raise exception 'FAIL: branch on the invoice: % % %', r.customer_gstin, r.customer_address, r.customer_state; end if;
  perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', jsonb_build_object('partner_code', 'MSWC', 'invoice_no', 'T/10', 'customer_id', cu, 'branch_id', br), '[{"description":"H","qty":1,"rate":10}]'), 'not one of this customer');
  insert into public.cfs_party_contacts (tenant_id, owner_table, owner_id, name) values (t, 'cfs_customers', cr, 'Sample Person');
  perform public.cfs_master_merge('cfs_customers', cu, cr);
  if (select owner_id from public.cfs_party_branches where id = br) <> cu or exists (select 1 from public.cfs_party_contacts where owner_id = cr) then raise exception 'FAIL: merge left the branch or contact behind'; end if;
  insert into public.cfs_vendors (tenant_id, zoho_id, name) values (t, 'V1', 'Unused Vendor') returning id into vd;
  insert into public.cfs_party_contacts (tenant_id, owner_table, owner_id, name) values (t, 'cfs_vendors', vd, 'Someone');
  if public.cfs_master_remove('cfs_vendors', vd, 'never used') <> 'deleted' then raise exception 'FAIL: remove'; end if;
  if exists (select 1 from public.cfs_party_contacts where owner_id = vd) then raise exception 'FAIL: its contact stayed'; end if;
  perform pg_temp.no(format('insert into cfs_party_contacts (tenant_id, owner_table, owner_id, name) values (%L, %L, %L, %L)', t, 'cfs_customers', gen_random_uuid(), 'x'), 'Entry not found');
  insert into public.cfs_lookups (tenant_id, kind, name) values (t, 'depot', 'Sample Depot'), (t, 'port', 'Nhava Sheva');

  -- another company sees and does nothing
  select id into other from public.tenants where name = 'Sample Forwarder';
  perform set_config('t.tenant', other::text, true);
  perform pg_temp.no(format('select * from cfs_out_check(%L)', jo), 'Not allowed'); perform pg_temp.no('select * from cfs_bank_free(''in'')', 'Not allowed'); perform pg_temp.no('select cfs_bank_feed_info()', 'Not allowed');
  set local role authenticated;
  if (select count(*) from public.cfs_party_branches) + (select count(*) from public.cfs_containers) + (select count(*) from public.cfs_bank_txns) > 0 then raise exception 'FAIL: another company reads Fedrex'; end if;
  reset role;
  -- a person of the yard: no bills, no bank, no money papers in the folder
  perform set_config('t.tenant', '', true), set_config('t.admin', '', true), set_config('t.uid', ops::text, true), set_config('t.keys', k_ops, true);
  insert into storage.objects (bucket_id, name) values ('cfs-files', t || '/bills/x/a.pdf'), ('cfs-files', t || '/receipts/x/a.pdf'), ('cfs-files', t || '/jo/x/a.pdf');
  set local role authenticated;
  if (select count(*) from storage.objects) <> 1 then raise exception 'FAIL: the yard reads money papers'; end if;
  if (select count(*) from public.cfs_party_docs) + (select count(*) from public.cfs_bill_files) + (select count(*) from public.cfs_bank_txns) > 0 then raise exception 'FAIL: the yard reads money tables'; end if;
  reset role;
  -- 3906: buying rates are saved whole, in order, by the right person; the yard does not read them; a stale form is refused
  perform set_config('t.admin', '1', true);
  declare v uuid; a uuid; h jsonb; ok jsonb := '[{"kind":"charge","charge_code":"scan","label":"Scan","rate20":10,"rate40":20},{"kind":"ground","label":"Rent","unit":"day","day_from":1,"day_to":3,"rate20":1,"rate40":2},{"kind":"ground","label":"Rent","unit":"day","day_from":4,"rate20":3,"rate40":4}]'; x jsonb;
  begin
    insert into public.cfs_vendors (tenant_id, zoho_id, name) values (t, 'V-buy', 'Sample CFS') returning id into v;
    h := jsonb_build_object('partner_code', 'MSWC', 'vendor_id', v, 'start_date', '2026-12-01', 'free_days', 14);
    set local role authenticated;
    foreach x in array array[jsonb_build_array(ok->0, ok->2), jsonb_build_array(ok->0, ok->1), '[]'::jsonb] loop
      begin perform public.cfs_save_buy_tariff(h, x); raise exception 'FAIL: wrong slabs saved'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
    end loop;
    a := public.cfs_save_buy_tariff(h, ok);
    begin perform public.cfs_save_buy_tariff(h || '{"start_date":"2026-12-20"}', ok); raise exception 'FAIL: a stale form was saved'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
    begin perform public.cfs_save_buy_tariff(h || '{"from_version":1}', ok); raise exception 'FAIL: two versions on one day'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
    perform public.cfs_save_buy_tariff(h || '{"start_date":"2026-12-20","from_version":1}', ok);
    if (select string_agg(version || status, ',' order by version) from public.cfs_buy_tariffs) is distinct from '1old,2active' then raise exception 'FAIL: versions'; end if;
    begin update public.cfs_buy_rates set rate20 = 99; raise exception 'FAIL: a used rate was changed'; exception when insufficient_privilege then null; end;
    reset role;
    perform set_config('t.admin', '', true), set_config('t.uid', ops::text, true), set_config('t.keys', k_ops, true);
    set local role authenticated;
    if (select count(*) from public.cfs_buy_tariffs) + (select count(*) from public.cfs_buy_rates) > 0 then raise exception 'FAIL: the yard reads the buying rates'; end if;
    begin perform public.cfs_save_buy_tariff(h || '{"start_date":"2026-12-28","from_version":2}', ok); raise exception 'FAIL: the yard saved rates'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
    reset role;
  end;
end $$;
rollback;
