-- the rules of 3900 to 3902, each tried the wrong way and the right way; everything rolls back
begin;
-- 3925 (the BL first) has its own part at the end; the parts before it try other rules on job orders without papers
alter table public.cfs_invoices disable trigger cfs_invoices_needs_bl;
create function pg_temp.no(q text, want text) returns void language plpgsql as $$
begin execute q; raise exception 'FAIL: went through: %', q;
exception when others then if sqlerrm like 'FAIL:%' then raise; end if; if sqlerrm not ilike '%' || want || '%' then raise exception 'FAIL: wrong refusal for "%": %', want, sqlerrm; end if; end $$;
create function pg_temp.miss(c uuid, d date default null) returns text language sql as $$ select array_to_string(missing, ', ') from public.cfs_out_check((select job_order_id from public.cfs_containers where id = c), d) where container_id = c $$;
-- 3916: sent, then decided by the first approver; who was signed in stays signed in
create function pg_temp.ok(inv uuid, yes boolean, why text default null) returns void language plpgsql as $$
declare u text := current_setting('t.uid', true); a text := current_setting('t.admin', true); q uuid;
begin
  perform set_config('t.uid', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579', true), set_config('t.admin', '1', true);
  q := public.cfs_proforma_send(inv); perform public.cfs_proforma_decide(q, yes, why, public.cfs_proforma_approvals(inv)->0->>'seen');
  perform set_config('t.uid', u, true), set_config('t.admin', a, true);
end $$;
-- 3920: the format as it comes back from a scan (made-up customer), and one piece changed in it
create function pg_temp.fm(inv text, day date, old text default 'zzz', new text default '') returns text language sql as $$ select replace(format(E'SAMPLE TDS Letterhead\nDate: 26/12/2026\nTo,\nFEDREX TERMINALS\nShop 1, Navi Mumbai 400707\nSubject: Tax deducted at source (TDS) deducted on invoice No. %1$s\nCompany Name: Sample Tds Importer\nCompany PAN No.: AAAPL1234C\nCompany TAN No.: MUMA12345B\nDear Sir,\nThis is to inform you that we have deducted TDS 2 %% against invoice No. %1$s Date %2$s.\nNet Amount: INR 1,000.00\nTDS Amount: INR 20.00\nTotal Amount: INR 1,180.00\nPaid Amount: INR 1,160.00\nWe hereby confirm that TDS certificate due to you will be issued within the due date.\nFollowing are the contact details of the person for getting TDS Certificates.\nName of the account person: Rahul Sample\nTelephone No.: 98200 00000\nEmail Id: a@sample.example\nAdditional contact person for collecting TDS certificate, if any:\nThanking you,\nFor Sample Tds Importer\n(Signature / Stamp)\nNote: in case of non-receipt of TDS credit in 26AS, FEDREX TERMINALS is free to lodge an official complaint to the TDS officials.', inv, to_char(day, 'DD/MM/YYYY')), old, new) $$;
do $$
declare t uuid := public.auth_tenant_id(); td date := (now() at time zone 'Asia/Kolkata')::date; ops uuid := gen_random_uuid(); acc uuid := gen_random_uuid(); adm uuid := gen_random_uuid();
  cu uuid; cr uuid; dup uuid; jo uuid; a uuid; b uuid; d uuid; l1 uuid; l2 uuid; n uuid; n2 uuid; inv uuid; inv2 uuid; bk uuid; br uuid; vd uuid; bl uuid; x text; j2 uuid; e uuid; i int; other uuid; s0 text; r record;
  k_ops text := 'cfs.jo.view,cfs.jo.use,cfs.out.view,cfs.out.use,cfs.noc.view,cfs.noc.use,cfs.docs.use'; k_acc text := 'cfs.jo.view,cfs.invoices.view,cfs.invoices.use,cfs.bills.view,cfs.bills.use,cfs.masters.view,cfs.masters.use,cfs.approvals.use';
begin
  insert into public.profiles (id, name) values (ops, 'Ops person'), (acc, 'Accounts person'), (adm, 'Admin person');
  insert into public.cfs_profit_viewers (user_id) values (adm); -- 3928: an Admin who may see profit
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
  inv := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'invoice_no', 'T/1', 'customer_id', cu, 'job_order_id', jo, 'lot_id', l1), '[{"description":"Handling","charge_code":"handling","qty":1,"rate":1000}]', jsonb_build_array(jsonb_build_object('container_id', a, 'container_no', 'ABCD1234567', 'storage_to', td)));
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
  perform pg_temp.no(format('update cfs_receipts set tds_letter_path = ''x/letter.pdf'' where invoice_id = %L and voided_at is null', inv), 'not passed as the TDS declaration');
  insert into public.tds_letter_checks (tenant_id, path, invoice_id, how, ok, kind, checked_by) values (t, 'x/letter.pdf', inv, 'ocr', true, 'declaration', acc);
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
  update public.cfs_invoices set needs_refresh = false where id = inv; perform pg_temp.no(format('select cfs_issue_invoice(%L)', inv), 'not approved yet'); perform pg_temp.ok(inv, true); perform public.cfs_issue_invoice(inv);
  insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount) values (t, inv2, td, 'Cash', 'R1', 1180); perform pg_temp.ok(inv2, true); perform public.cfs_issue_invoice(inv2);
  -- 3903: a proforma goes by its own number; the tax number comes when it is issued, once in the company
  perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', jsonb_build_object('partner_code', 'MSWC', 'customer_id', cr), '[{"description":"H","qty":1,"rate":10}]'), 'proforma number');
  inv2 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'DRT', 'proforma_no', 'PI/1', 'customer_id', cr), '[{"description":"H","qty":1,"rate":100}]');
  if (select invoice_no from public.cfs_invoices where id = inv2) <> 'PI/1' then raise exception 'FAIL: a draft goes by its proforma number'; end if;
  perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', jsonb_build_object('partner_code', 'DRT', 'proforma_no', 'pi/1', 'invoice_no', 'Z/9', 'customer_id', cr), '[{"description":"H","qty":1,"rate":10}]'), 'already used');
  perform pg_temp.ok(inv2, true);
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
  perform pg_temp.no(format('update cfs_job_orders set closed = true where id = %L', jo), 'purchase bills are approved'); -- 3917
  update public.cfs_bills set status = 'approved' where id = vd;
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
    if (select string_agg(version || status, ',' order by version) from public.cfs_buy_tariffs where partner_code = 'MSWC') is distinct from '1old,2active' then raise exception 'FAIL: versions'; end if;
    -- 3912: a rate for one kind of job order and for a weight slab
    perform public.cfs_save_buy_tariff(h || '{"partner_code":"DRT"}', '[{"kind":"charge","charge_code":"handling","label":"H","jo_type":"DPD","rate20":1},{"kind":"charge","charge_code":"buy_rail_in","label":"R","ton_from":10,"ton_to":20,"rate20":2},{"kind":"charge","charge_code":"buy_rail_in","label":"R","ton_from":20,"rate20":3}]');
    if (select string_agg(concat_ws('/', q.jo_type, q.ton_from, q.ton_to, q.rate20), ',' order by q.sort) from public.cfs_buy_rates q join public.cfs_buy_tariffs b on b.id = q.tariff_id where b.partner_code = 'DRT') is distinct from 'DPD/1,10/20/2,20/3' then raise exception 'FAIL: job type and weight slab'; end if;
    perform pg_temp.no(format('select cfs_save_buy_tariff(%L, %L)', h || '{"partner_code":"DRT","start_date":"2026-12-20","from_version":1}', '[{"kind":"charge","charge_code":"x","label":"R","ton_from":20,"ton_to":10,"rate20":2}]'), 'ton_check');
    perform pg_temp.no(format('select cfs_save_buy_tariff(%L, %L)', h || '{"partner_code":"DRT","start_date":"2026-12-20","from_version":1}', '[{"kind":"charge","charge_code":"x","label":"R","jo_type":"Other","rate20":2}]'), 'jo_type_check');
    begin update public.cfs_buy_rates set rate20 = 99; raise exception 'FAIL: a used rate was changed'; exception when insufficient_privilege then null; end;
    reset role;
    perform set_config('t.admin', '', true), set_config('t.uid', ops::text, true), set_config('t.keys', k_ops, true);
    set local role authenticated;
    if (select count(*) from public.cfs_buy_tariffs) + (select count(*) from public.cfs_buy_rates) > 0 then raise exception 'FAIL: the yard reads the buying rates'; end if;
    begin perform public.cfs_save_buy_tariff(h || '{"start_date":"2026-12-28","from_version":2}', ok); raise exception 'FAIL: the yard saved rates'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
    reset role;
  end;
  -- 3907: a tariff is edited in place or as a next version, whole, by the right person; blank free days come from it; extra storage days stop the gate; a proforma needs its approval; notices once per stage
  perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
  declare c3 uuid; f uuid; f2 uuid; j uuid; b1 uuid; i1 uuid; ln jsonb := '[{"cargo_type":"General","delivery":"Factory destuff","jo_type":"DPD","size":"20","item_name":"Handling","rate":100}]'; ad jsonb := '[{"code":"scan","label":"Scan","size":"20","rate":10},{"code":"scan","label":"Scan","size":"40","rate":20}]';
    sl jsonb := '[{"day_from":1,"day_to":3,"rate20":1,"rate40":2},{"day_from":4,"rate20":3,"rate40":4}]'; ea timestamptz; x jsonb; il jsonb := '[{"description":"Handling","charge_code":"handling","qty":1,"rate":100}]';
  begin
    insert into public.cfs_customers (tenant_id, zoho_id, name) values (t, 'T-3907', 'Sample Slab Importer') returning id into c3;
    insert into public.cfs_tariffs (tenant_id, customer_id, customer_name, partner_code, name, start_date) values (t, c3, 'Sample Slab Importer', 'MSWC', 'S', td - 30) returning id into f;
    set local role authenticated;
    foreach x in array array[jsonb_build_array(sl->0), jsonb_build_array(sl->1), jsonb_build_array(sl->0, sl->1 || '{"day_from":5}'), jsonb_build_array(sl->1 || '{"day_from":1}', sl->1)] loop
      begin perform public.cfs_save_tariff(f, false, '{}', ln, ad, x); raise exception 'FAIL: wrong slabs saved: %', x; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
    end loop;
    begin perform public.cfs_save_tariff(f, false, '{}', ln, ad || (ad->0), sl); raise exception 'FAIL: a charge twice'; exception when others then if sqlerrm not like '%twice%' then raise; end if; end;
    perform public.cfs_save_tariff(f, false, '{"free_days":"5"}', ln, ad, sl);
    select edited_at into ea from public.cfs_tariffs where id = f;
    begin perform public.cfs_save_tariff(f, false, '{"free_days":"6"}', ln, ad, sl); raise exception 'FAIL: a stale tariff form was saved'; exception when others then if sqlerrm not like '%someone else%' then raise; end if; end;
    perform public.cfs_save_tariff(f, false, jsonb_build_object('free_days', '5', 'edited_at', ea), jsonb_build_array(ln->0 || '{"rate":120}'), jsonb_build_array(ad->0), sl);
    if (select rate from public.cfs_tariff_lines where tariff_id = f) <> 120 or (select count(*) from public.cfs_tariff_addons where tariff_id = f) <> 1 or (select count(*) from public.cfs_tariff_slabs where tariff_id = f) <> 2 then raise exception 'FAIL: the tariff was not edited in place'; end if;
    select edited_at into ea from public.cfs_tariffs where id = f;
    begin perform public.cfs_save_tariff(f, true, jsonb_build_object('start_date', td - 30, 'edited_at', ea), ln, ad, sl); raise exception 'FAIL: two versions on one day'; exception when others then if sqlerrm not like '%must start after%' then raise; end if; end;
    f2 := public.cfs_save_tariff(f, true, jsonb_build_object('start_date', td - 1, 'free_days', '7', 'edited_at', ea), ln, ad, sl);
    if (select status from public.cfs_tariffs where id = f) <> 'old' or (select version from public.cfs_tariffs where id = f2) <> 2 or (select rate from public.cfs_tariff_lines where tariff_id = f) <> 120 then raise exception 'FAIL: the next version'; end if;
    begin perform public.cfs_save_tariff(f, false, '{}', ln, ad, sl); raise exception 'FAIL: an old version was edited'; exception when others then if sqlerrm not like '%running version%' then raise; end if; end;
    reset role;
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no, eta, status, delivery_type) values (t, 'MSWC', c3, 'Sample Slab Importer', 'BL-3907', td, 'ready', 'loaded') returning id into j;
    insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, port_in_date) values (t, j, 'ABCD3907001', '20GP', td - 12) returning id into b1;
    perform pg_temp.no(format('update cfs_containers set cfs_in_date = %L, port_out_date = %L where id = %L', td - 9, td - 13, b1), 'before port in');
    perform pg_temp.no(format('update cfs_containers set cfs_in_date = %L, port_out_date = %L where id = %L', td - 9, td - 8, b1), 'after CFS IN');
    update public.cfs_containers set cfs_in_date = td - 9, trailer_no = 'mh 04 ab 1234', condition_remark = ' dent on left side ' where id = b1;
    if (select concat_ws('|', free_days, port_out_date - td, trailer_no, condition_remark) from public.cfs_containers where id = b1) <> '5|-9|MH04AB1234|dent on left side' then raise exception 'FAIL: CFS IN: %', (select concat_ws('|', free_days, port_out_date - td, trailer_no, condition_remark) from public.cfs_containers where id = b1); end if;
    i1 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'P-3907', 'customer_id', c3, 'job_order_id', j, 'delivery_date', td - 2), il, jsonb_build_array(jsonb_build_object('container_id', b1, 'container_no', 'ABCD3907001', 'storage_to', td - 2)));
    if (select delivery_date from public.cfs_invoices where id = i1) <> td - 2 then raise exception 'FAIL: the delivery date'; end if;
    if pg_temp.miss(b1, td) not like '%an invoice for 2 more days of storage' or pg_temp.miss(b1, td - 2) like '%of storage%' then raise exception 'FAIL: extra days: %', pg_temp.miss(b1, td); end if;
    perform public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'P-3907B', 'customer_id', c3, 'job_order_id', j), il, jsonb_build_array(jsonb_build_object('container_id', b1, 'container_no', 'ABCD3907001', 'storage_to', td)));
    if pg_temp.miss(b1, td) like '%of storage%' then raise exception 'FAIL: the extra days are billed'; end if;
    perform pg_temp.no(format('update cfs_invoices set approved_at = now() where id = %L', i1), 'Approve step');
    perform pg_temp.ok(i1, false, 'Rate is wrong'); perform pg_temp.ok(i1, true);
    if (select approve_note from public.cfs_invoices where id = i1) is not null then raise exception 'FAIL: the note stays after the approval'; end if;
    perform public.cfs_save_invoice(jsonb_build_object('id', i1, 'partner_code', 'MSWC', 'proforma_no', 'P-3907', 'customer_id', c3, 'job_order_id', j), il);
    if (select approved_at from public.cfs_invoices where id = i1) is not null then raise exception 'FAIL: a changed proforma is still approved'; end if;
    insert into public.cfs_notices (tenant_id, container_id, job_order_id, stage, sent_on, sent_to) values (t, b1, j, 30, td, 'Importer');
    perform pg_temp.no(format('insert into cfs_notices (tenant_id, container_id, job_order_id, stage, sent_on, sent_to) values (%L, %L, %L, 30, %L, %L)', t, b1, j, td, 'Line'), 'duplicate');
    perform set_config('t.admin', '', true), set_config('t.uid', ops::text, true), set_config('t.keys', k_ops, true);
    perform pg_temp.no(format('select cfs_decide_proforma(%L, true)', i1), 'Load the page again'); perform pg_temp.no(format('select cfs_save_tariff(%L, false, %L, %L, %L, %L)', f2, '{}', ln, ad, sl), 'Not allowed');
    set local role authenticated;
    if (select count(*) from public.cfs_tariff_slabs) > 0 then raise exception 'FAIL: the yard reads the slabs'; end if;
    if (select count(*) from public.cfs_notices) <> 1 then raise exception 'FAIL: the yard does not see the notices'; end if;
    reset role;
  end;
  -- 3908: advances, deposits and refunds: numbered, on a bank line or an advice, used only by the same customer's invoices, never more than what is left
  perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true), set_config('t.keys', k_acc || ',cfs.bank.view', true);
  declare c4 uuid; c5 uuid; b1 uuid; b2 uuid; a1 uuid; a2 uuid; rf uuid; i1 uuid; i2 uuid; r1 uuid; q text; il jsonb := '[{"description":"Handling","charge_code":"handling","qty":1,"rate":1000}]'; tot numeric;
  begin
    insert into public.cfs_customers (tenant_id, zoho_id, name) values (t, 'T-3908', 'Sample Deposit Importer') returning id into c4;
    insert into public.cfs_customers (tenant_id, zoho_id, name) values (t, 'T-3908b', 'Sample Other Importer') returning id into c5;
    insert into public.cfs_bank_txns (tenant_id, txn_date, narration, credit) values (t, td, 'NEFT DEPOSIT', 3000) returning id into b1;
    insert into public.cfs_bank_txns (tenant_id, txn_date, narration, debit) values (t, td, 'REFUND', 300) returning id into b2;
    q := 'insert into cfs_advances (tenant_id, kind, customer_id, customer_name, received_on, reference, amount, bank_txn_id, of_id, mode) values (%L, %L, %L, %L, %L, %L, %s, %L, %L, %L)';
    perform pg_temp.no(format(q, t, 'advance', c4, 'x', td + 1, 'U9', 100, b1, null, 'IMPS'), 'future');
    perform pg_temp.no(format(q, t, 'advance', c4, 'x', td, ' ', 100, b1, null, 'IMPS'), 'UTR');
    perform pg_temp.no(format(q, t, 'advance', c4, 'x', td, 'U9', 100, null, null, 'IMPS'), 'payment advice');
    perform pg_temp.no(format(q, t, 'advance', c4, 'x', td, 'U9', 3001, b1, null, 'IMPS'), 'does not cover');
    execute format(q, t, 'deposit', c4, 'x', td, 'U9', 2000, b1, null, 'IMPS'); select id into a1 from public.cfs_advances where customer_id = c4;
    if (select customer_name || kind || split_part(adv_no, '/', 1) || right(adv_no, 5) || created_by_name from public.cfs_advances where id = a1) <> 'Sample Deposit ImporterdepositFAD/0001Accounts person' then raise exception 'FAIL: the deposit row'; end if;
    if (select free from public.cfs_bank_free('in') where id = b1) <> 1000 or (select match_status from public.cfs_bank_txns where id = b1) <> 'approved' then raise exception 'FAIL: the bank line keeps the rest'; end if;
    i1 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'P-3908', 'customer_id', c4), il); i2 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'P-3908B', 'customer_id', c5), il);
    select total into tot from public.cfs_invoices where id = i1;
    q := 'insert into cfs_receipts (tenant_id, invoice_id, received_on, mode, amount, advance_id, paid_how) values (%L, %L, %L, %L, %s, %L, %L)';
    perform pg_temp.no(format(q, t, i2, td, 'Advance', 100, a1, 'full'), 'not to the customer of this invoice');
    perform pg_temp.no(format(q, t, i1, td, 'Advance', 100, null, 'full'), 'Pick the advance');
    perform pg_temp.no(format(q, t, i1, td - 1, 'Advance', 100, a1, 'full'), 'before that day');
    perform pg_temp.no(format(q, t, i1, td, 'Advance', tot + 1, a1, 'full'), 'more than is still due');
    execute format(q, t, i1, td, 'Cash', tot, a1, 'full'); select id into r1 from public.cfs_receipts where invoice_id = i1;
    if (select mode || (reference = (select adv_no from public.cfs_advances where id = a1)) from public.cfs_receipts where id = r1) <> 'Advancetrue' or (select paid_amount from public.cfs_invoices where id = i1) <> tot then raise exception 'FAIL: paid from the deposit'; end if;
    if (select left_amount from public.cfs_advances_left(i1)) <> 2000 - tot or (select count(*) from public.cfs_advances_left(i2)) <> 0 then raise exception 'FAIL: what is left'; end if;
    perform pg_temp.no(format('update cfs_advances set voided_at = now(), void_reason = %L where id = %L', 'Wrong', a1), 'Void that first');
    perform pg_temp.no(format('update cfs_advances set amount = 1 where id = %L', a1), 'never edited');
    perform pg_temp.no(format('update cfs_invoices set customer_id = %L where id = %L', c5, i1), 'customer cannot change');
    -- given back: not more than is left, its own number, on a line that went out
    q := 'insert into cfs_advances (tenant_id, kind, customer_id, customer_name, received_on, reference, amount, bank_txn_id, of_id) values (%L, %L, %L, %L, %L, %L, %s, %L, %L)';
    perform pg_temp.no(format(q, t, 'refund', c5, 'x', td, 'R9', 2000, b2, a1), 'is left of FAD');
    perform pg_temp.no(format(q, t, 'refund', c5, 'x', td, 'R9', 300, b1, a1), 'does not cover');
    perform pg_temp.no(format(q, t, 'refund', c5, 'x', td, 'R9', 300, b2, null), 'given back');
    execute format(q, t, 'refund', c5, 'x', td, 'R9', 300, b2, a1); select id into rf from public.cfs_advances where kind = 'refund';
    if (select customer_id from public.cfs_advances where id = rf) <> c4 or (select adv_no from public.cfs_advances where id = rf) not like 'FRF/%/0001' or (select left_amount from public.cfs_advances_left(i1)) <> 2000 - tot - 300 or exists (select 1 from public.cfs_bank_free('out') where id = b2) then raise exception 'FAIL: the refund'; end if;
    perform pg_temp.no(format('update cfs_advances set voided_at = now() where id = %L', rf), 'reason');
    update public.cfs_advances set voided_at = now(), void_reason = 'Came back' where id = rf;
    if not exists (select 1 from public.cfs_bank_free('out') where id = b2) then raise exception 'FAIL: a voided refund frees the line'; end if;
    -- a voided payment and a cancelled invoice give their part back
    update public.cfs_receipts set voided_at = now(), void_reason = 'Wrong' where id = r1;
    if public._cfs_advance_left(a1) <> 2000 then raise exception 'FAIL: a voided payment gives the deposit back'; end if;
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, amount, advance_id, paid_how) values (t, i1, td, tot, a1, 'full');
    perform pg_temp.ok(i1, true); perform public.cfs_issue_invoice(i1, 'T/3908');
    update public.cfs_invoices set status = 'cancelled', cancel_reason = 'Wrong party' where id = i1;
    if public._cfs_advance_left(a1) <> 2000 then raise exception 'FAIL: a cancelled invoice gives the deposit back'; end if;
    update public.cfs_advances set voided_at = now(), void_reason = 'Typed twice' where id = a1;
    if (select free from public.cfs_bank_free('in') where id = b1) <> 3000 then raise exception 'FAIL: a voided deposit frees the line'; end if;
    insert into public.cfs_advances (tenant_id, kind, customer_id, customer_name, received_on, reference, amount, mode) values (t, 'advance', c4, 'x', td, 'C1', 50, 'Cash') returning id into a2;
    if (select adv_no from public.cfs_advances where id = a2) not like '%/0002' then raise exception 'FAIL: a voided number is used again'; end if;
    perform pg_temp.no(format('insert into cfs_receipts (tenant_id, invoice_id, received_on, amount, advance_id) values (%L, %L, %L, 100, %L)', t, public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'P-3908C', 'customer_id', c4), il), td, a2), 'is left of FAD');
    -- two customers made one: the advance and the invoice paid from it go along, and nothing is loose afterwards
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, amount, advance_id) select t, id, td, 20, a2 from public.cfs_invoices where proforma_no = 'P-3908C';
    perform set_config('t.admin', '1', true);
    if public.cfs_master_uses('cfs_customers', c4) < 3 then raise exception 'FAIL: the master does not count advances'; end if;
    perform public.cfs_master_merge('cfs_customers', c5, c4);
    if (select customer_id::text || customer_name from public.cfs_advances where id = a2) <> c5 || 'Sample Other Importer' or (select customer_id from public.cfs_invoices where proforma_no = 'P-3908C') <> c5 or public._cfs_advance_left(a2) <> 30 then raise exception 'FAIL: the merge'; end if;
    perform pg_temp.no(format('update cfs_advances set customer_id = %L where id = %L', c4, a2), 'never edited');
    perform set_config('t.uid', ops::text, true), set_config('t.admin', '', true), set_config('t.keys', k_ops, true);
    perform pg_temp.no('select * from cfs_advances_left()', 'Not allowed');
    set local role authenticated;
    if (select count(*) from public.cfs_advances) > 0 then raise exception 'FAIL: the yard reads the advances'; end if;
    reset role;
  end;
  -- 3909: a login is suspended and opened again, with a reason, by a Fedrex Admin only
  declare s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid(); ad uuid := gen_random_uuid(); q text := 'select cfs_set_login(%L, %L, %L)';
  begin
    insert into public.tenants (id, name) values (gen_random_uuid(), 'Other sample company') returning id into other;
    insert into public.profiles (id, name) values (s1, 'Staff one'), (s2, 'Staff in two'), (s3, 'Admin elsewhere'), (ad, 'Second admin');
    insert into public.memberships (user_id, tenant_id, role) values (s1, t, 'operations'), (s2, t, 'operations'), (s2, other, 'operations'), (s3, t, 'operations'), (s3, other, 'admin'), (ad, t, 'admin'), (adm, t, 'admin');
    perform pg_temp.no(format(q, s1, 'Suspended', 'x'), 'Only a Fedrex Admin'); perform pg_temp.no('select * from cfs_people_logins()', 'Only a Fedrex Admin');
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    perform pg_temp.no(format(q, s1, 'Suspended', ' '), 'reason'); perform pg_temp.no(format(q, s1, 'Gone', 'x'), 'Choose'); perform pg_temp.no(format(q, adm, 'Suspended', 'x'), 'yourself');
    perform pg_temp.no(format(q, ad, 'Suspended', 'x'), 'An Admin is not'); perform pg_temp.no(format(q, s3, 'Suspended', 'x'), 'Admin of another company'); perform pg_temp.no(format(q, gen_random_uuid(), 'Suspended', 'x'), 'not in Fedrex');
    perform public.cfs_set_login(s1, 'Suspended', 'Left the company'); perform pg_temp.no(format(q, s1, 'Suspended', 'x'), 'already');
    if (select status || last_status || last_reason || last_by || elsewhere from public.cfs_people_logins() where user_id = s1) <> 'SuspendedSuspendedLeft the companyAdmin personfalse' then raise exception 'FAIL: the list after a suspension'; end if;
    perform public.cfs_set_login(s1, 'Active', 'Back'); if (select status from public.profiles where id = s1) <> 'Active' or (select count(*) from public.cfs_login_log where user_id = s1) <> 2 then raise exception 'FAIL: opened again'; end if;
    -- someone of two companies: opened again here only when Fedrex suspended them
    update public.profiles set status = 'Suspended' where id = s2; perform pg_temp.no(format(q, s2, 'Active', 'x'), 'Another company suspended');
    update public.profiles set status = 'Active' where id = s2; perform public.cfs_set_login(s2, 'Suspended', 'Leave'); perform public.cfs_set_login(s2, 'Active', 'Back');
    set local role authenticated; perform pg_temp.no('select * from cfs_login_log', 'permission denied'); reset role;
  end;
  -- 3910: Fedrex staff accept the terms at a new sign-in, once for each text; the Admin sees who has; the record stays
  declare p1 uuid := gen_random_uuid(); s_old uuid := gen_random_uuid(); s_new uuid := gen_random_uuid(); j jsonb; v_id uuid; n0 int;
  begin
    insert into public.profiles (id, name) values (p1, 'Terms person'); insert into public.memberships (user_id, tenant_id, role) values (p1, t, 'operations');
    insert into auth.sessions values (s_old, p1, now() - interval '1 day'), (s_new, p1, now() + interval '1 minute');
    perform set_config('t.uid', p1::text, true), set_config('t.admin', '', true), set_config('t.jwt', jsonb_build_object('session_id', s_old)::text, true);
    if (public.staff_terms_status() ->> 'ask')::boolean then raise exception 'FAIL: someone at work is interrupted by the terms'; end if;
    perform set_config('t.jwt', jsonb_build_object('session_id', s_new)::text, true); j := public.staff_terms_status(); v_id := (j ->> 'id')::uuid;
    if not (j ->> 'ask')::boolean or (j ->> 'changed')::boolean or j ->> 'body' not like '%only for Fedrex Terminals'' work%' then raise exception 'FAIL: the terms are not asked at the next sign-in: %', j; end if;
    perform pg_temp.no('select staff_terms_overview()', 'Only an Admin'); perform pg_temp.no('select set_staff_terms(''Another text, long enough to save.'')', 'Only an Admin');
    perform public.accept_staff_terms(v_id); perform public.accept_staff_terms(v_id);
    if (public.staff_terms_status() ->> 'ask')::boolean or (select count(*) from public.staff_terms_acceptances where user_id = p1) <> 1 then raise exception 'FAIL: one tick, kept once'; end if;
    perform pg_temp.no('delete from staff_terms_acceptances', 'only added to'); perform pg_temp.no('update staff_terms set body = body || ''x''', 'only added to');
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    j := public.staff_terms_overview(); if j #>> '{log,0,name}' <> 'Terms person' or not exists (select 1 from jsonb_array_elements(j -> 'people') pp where pp.value ->> 'accepted_at' is null) then raise exception 'FAIL: the list of who has and has not: %', j; end if;
    perform public.set_staff_terms('A second text of the terms, long enough to save.');
    perform set_config('t.uid', p1::text, true), set_config('t.admin', '', true); update auth.sessions set created_at = now() + interval '1 hour' where id = s_new;
    j := public.staff_terms_status(); if not (j ->> 'ask')::boolean or not (j ->> 'changed')::boolean then raise exception 'FAIL: a new text is asked again'; end if;
    perform pg_temp.no(format('select accept_staff_terms(%L)', v_id), 'have changed');
    -- a data request that came by mail: only an Admin writes it down, and the Fedrex Admins are told when it is due soon or late
    perform pg_temp.no('select data_request_log(''Delete'', ''My phone number'', ''Sample Person'', null, null, ''Mail'', null)', 'Only an Admin');
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    perform public.data_request_log('Delete', 'My phone number', 'Sample Person', null, null, 'Mail', null);
    if public.cfs_data_requests_remind() <> 0 then raise exception 'FAIL: reminded 30 days before'; end if;
    perform public.data_request_log('Correct', 'My name', 'Sample Person', null, null, 'Phone', (now() at time zone 'Asia/Kolkata')::date - 31);
    n0 := public.cfs_data_requests_remind();
    if n0 = 0 or not exists (select 1 from public.notifications where user_id = adm and title = '1 data request to answer, 1 late' and link = '/cfs/settings?tab=requests') then raise exception 'FAIL: the reminder'; end if;
    if exists (select 1 from public.notifications where user_id = p1) then raise exception 'FAIL: staff are told of a data request'; end if;
    set local role authenticated; perform pg_temp.no('select cfs_data_requests_remind()', 'permission denied'); reset role;
  end;
  -- 3911: a storage table for a kind of job order, and the free days that come with it
  declare c1 uuid; c2 uuid; f1 uuid; f2 uuid; g uuid; ea timestamptz; j uuid; b uuid; sl jsonb := '[{"day_from":1,"day_to":6,"rate20":0,"rate40":0},{"day_from":7,"day_to":null,"rate20":10,"rate40":20}]'; m3 jsonb := '[{"code":"storage_mult_3x","label":"ODC","multiplier":3}]';
    k text; who uuid; want int; got int; n int := 0;
  begin
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    insert into public.cfs_customers (tenant_id, zoho_id, name) values (t, 'T3911A', 'Sample No Storage') returning id into c1;
    insert into public.cfs_customers (tenant_id, zoho_id, name) values (t, 'T3911B', 'Sample No Tariff') returning id into c2;
    insert into public.cfs_tariffs (tenant_id, customer_id, customer_name, partner_code, name, start_date, free_days) values (t, c1, 'Sample No Storage', 'MSWC', 'x', td - 30, 9) returning id into f1;
    insert into public.cfs_tariff_lines (tenant_id, tariff_id, cargo_type, delivery, jo_type, size) values (t, f1, 'General', 'Factory destuff', 'DPD', '20');
    perform pg_temp.no(format('insert into cfs_tariffs (tenant_id, customer_id, customer_name, partner_code, name, standard_for) values (%L, %L, ''x'', ''MSWC'', ''x'', ''DPD'')', t, c1), 'standard_for_check');
    insert into public.cfs_tariffs (tenant_id, customer_name, partner_code, name, start_date, free_days, standard_for) values (t, 'Every customer, DPD', 'MSWC', 'Storage, DPD', td - 30, 6, 'DPD') returning id into g;
    insert into public.cfs_tariffs (tenant_id, customer_name, partner_code, name, start_date, free_days, standard_for) values (t, 'Every customer, En-Block', 'MSWC', 'Storage, En-Block', td - 30, 0, 'Enbloc');
    perform pg_temp.no(format('insert into cfs_tariffs (tenant_id, customer_name, partner_code, name, standard_for) values (%L, ''y'', ''MSWC'', ''y'', ''DPD'')', t), 'cfs_tariffs_one_standard');
    perform pg_temp.no(format('select cfs_save_tariff(%L, false, ''{}'', ''[]'', ''[]'', ''[]'')', g), 'needs its day slabs');
    perform pg_temp.no(format('select cfs_save_tariff(%L, false, ''{}'', ''[]'', ''[]'', %L)', f1, sl), 'no handling rates');
    perform public.cfs_save_tariff(g, false, '{"free_days":"6","storage_from":"day_one"}', '[]', m3, sl); select edited_at into ea from public.cfs_tariffs where id = g;
    perform public.cfs_save_tariff(g, false, jsonb_build_object('free_days', '6', 'storage_from', 'day_one', 'edited_at', ea), '[]', jsonb_set(m3, '{0,multiplier}', '4'), sl); select edited_at into ea from public.cfs_tariffs where id = g;
    if (select multiplier from public.cfs_tariff_addons where tariff_id = g) <> 4 then raise exception 'FAIL: a changed multiple is not saved'; end if;
    f2 := public.cfs_save_tariff(g, true, jsonb_build_object('start_date', td - 20, 'free_days', '7', 'storage_from', 'day_one', 'edited_at', ea), '[]', m3, sl);
    if (select standard_for || status from public.cfs_tariffs where id = f2) <> 'DPDactive' or (select status from public.cfs_tariffs where id = g) <> 'old' then raise exception 'FAIL: the next version of a storage table'; end if;
    -- customer, kind of job order, free days expected
    for who, k, want in values (c1, 'DPD', 9), (c1, 'Enbloc', 0), (c1, 'Non-DPD', 9), (c2, 'DPD', 7), (c2, 'Enbloc', 0), (c2, 'Non-DPD', null::int) loop
      n := n + 1;
      insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no, eta, status, delivery_type, jo_type) values (t, 'MSWC', who, 'S', 'BL-3911-' || n, td, 'ready', 'loaded', k) returning id into j;
      insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, port_in_date) values (t, j, 'ABCD391100' || n, '20GP', td - 5) returning id into b;
      update public.cfs_containers set cfs_in_date = td - 4 where id = b;
      select free_days into got from public.cfs_containers where id = b;
      if got is distinct from want then raise exception 'FAIL: free days for % %: % instead of %', n, k, got, want; end if;
    end loop;
    update public.cfs_tariffs set free_days = 2, storage_rate = 5 where id = f1; -- their own storage: their own free days
    if public._cfs_free_days((select id from public.cfs_job_orders where mbl_no = 'BL-3911-1'), td) <> 2 then raise exception 'FAIL: own storage, own free days'; end if;
    -- 3924: En-Block has no free days: with the customer's own storage, when a number is typed, and after a change of type; the invoice keeps free and paid days
    if public._cfs_free_days((select id from public.cfs_job_orders where mbl_no = 'BL-3911-2'), td) <> 0 then raise exception 'FAIL: 3924 En-Block, own storage'; end if;
    select c.id, c.job_order_id into b, j from public.cfs_containers c join public.cfs_job_orders o on o.id = c.job_order_id where o.mbl_no = 'BL-3911-2';
    update public.cfs_containers set free_days = 14 where id = b; if (select free_days from public.cfs_containers where id = b) <> 0 then raise exception 'FAIL: 3924 typed free days on En-Block'; end if;
    update public.cfs_job_orders set jo_type = 'DPD', change_reason = 'test' where id = j; if (select free_days from public.cfs_containers where id = b) <> 2 then raise exception 'FAIL: 3924 En-Block to DPD'; end if;
    g := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'P-3924', 'customer_id', c1, 'job_order_id', j), '[{"description":"Storage","charge_code":"storage_per_day","qty":3,"rate":5}]', jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'ABCD3911002', 'free_days', 2, 'paid_days', 3)));
    if (select free_days || '|' || paid_days from public.cfs_invoice_containers where invoice_id = g) <> '2|3' then raise exception 'FAIL: 3924 days on the invoice'; end if;
    perform public.cfs_save_invoice(jsonb_build_object('id', g, 'partner_code', 'MSWC', 'proforma_no', 'P-3924', 'customer_id', c1, 'job_order_id', j), '[{"description":"H","charge_code":"handling","qty":1,"rate":5}]', jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'ABCD3911002')));
    if (select coalesce(free_days::text, '-') || '|' || coalesce(paid_days::text, '-') from public.cfs_invoice_containers where invoice_id = g) <> '2|-' then raise exception 'FAIL: 3924 a page from before this change'; end if;
    update public.cfs_job_orders set jo_type = 'Enbloc', change_reason = 'test' where id = j; if (select free_days from public.cfs_containers where id = b) <> 0 or not (select needs_refresh from public.cfs_invoices where id = g) then raise exception 'FAIL: 3924 DPD to En-Block'; end if;
  end;
  -- 3913: a cancelled job order, an Admin's own note, a deleted draft
  declare j1 uuid; j2 uuid; c1 uuid; v uuid; nt uuid; o text;
  begin
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no, eta, status, delivery_type) values (t, 'MSWC', cu, 'Sample Importer', 'BL-3913-1', td, 'ready', 'loaded') returning id, jo_no into j1, o;
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no, eta, status, delivery_type) values (t, 'MSWC', cu, 'Sample Importer', 'BL-3913-2', td, 'ready', 'loaded') returning id into j2;
    insert into public.cfs_containers (tenant_id, job_order_id, container_no, size) values (t, j1, 'ABCD3913001', '20GP') returning id into c1;
    perform pg_temp.no(format('insert into cfs_containers (tenant_id, job_order_id, container_no) values (%L, %L, ''ABCD3913001'')', t, j2), 'already open in job order ' || o);
    update public.cfs_job_orders set cancelled_at = now(), cancel_reason = 'Wrong BL' where id = j1;
    insert into public.cfs_containers (tenant_id, job_order_id, container_no, size) values (t, j2, 'ABCD3913001', '20GP');
    perform pg_temp.no(format('update cfs_containers set port_in_date = %L where id = %L', td, c1), 'is cancelled');
    perform pg_temp.no(format('update cfs_job_orders set cancelled_at = null where id = %L', j1), 'stays cancelled');
    update public.cfs_containers set seal_no = 'S1' where id = c1; -- its papers can still be put right
    -- an Admin decides their own note; anyone else does not
    insert into public.cfs_notes (tenant_id, kind, note_no, note_date, amount, gst, reason, created_by) values (t, 'credit', 'CN-3913-1', td, 100, 18, 'Rate difference', adm) returning id into nt;
    update public.cfs_notes set status = 'approved' where id = nt;
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true), set_config('t.keys', k_acc, true);
    insert into public.cfs_notes (tenant_id, kind, note_no, note_date, amount, gst, reason, created_by) values (t, 'debit', 'DN-3913-2', td, 100, 18, 'Rate difference', acc) returning id into nt;
    perform pg_temp.no(format('update cfs_notes set status = ''approved'' where id = %L', nt), 'your own note');
    -- a job order with a deleted draft closes; with a draft it does not
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    set local session_replication_role = replica;
    update public.cfs_containers set port_in_date = td - 2, cfs_in_date = td - 2, cfs_out_date = td where job_order_id = j2; update public.cfs_job_orders set invoiced = true where id = j2;
    insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, proforma_no, invoice_date, job_order_id, customer_name, status) values (t, 'MSWC', 'PI-3913', 'PI-3913', td, j2, 'Sample Importer', 'draft') returning id into v;
    set local session_replication_role = origin;
    perform pg_temp.no(format('update cfs_job_orders set closed = true where id = %L', j2), 'none left as a draft');
    set local session_replication_role = replica; update public.cfs_invoices set deleted_at = now() where id = v; set local session_replication_role = origin;
    perform pg_temp.no(format('update cfs_job_orders set closed = true where id = %L', j2), 'purchase bill is entered'); -- 3917
    insert into public.cfs_bills (tenant_id, bill_no, vendor_name, job_order_id, status) values (t, 'B-3913', 'Sample Transporter', j2, 'approved');
    update public.cfs_job_orders set closed = true where id = j2;
  end;
  -- 3914: money
  declare c1 uuid; f1 uuid; j1 uuid; b1 uuid; b2 uuid; v1 uuid; v2 uuid; n1 uuid; ve uuid; bl1 uuid; got int; o text; ea timestamptz; ln jsonb; adv numeric;
  begin
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    insert into public.cfs_customers (tenant_id, zoho_id, name, gstin) values (t, 'T3914', 'Sample Money', '27AAAAA0000A1Z5') returning id into c1;
    insert into public.cfs_tariffs (tenant_id, customer_id, customer_name, partner_code, name, start_date, free_days, storage_rate) values (t, c1, 'Sample Money', 'MSWC', 'x', td - 60, 10, 100) returning id into f1;
    if (select start_date from public.cfs_tariffs where id = f1) <> td - 60 then raise exception 'FAIL: start date'; end if;
    insert into public.cfs_tariff_lines (tenant_id, tariff_id, cargo_type, delivery, jo_type, size, rate, free_days) values (t, f1, 'General', 'Dock destuff', 'Non-DPD', '20', 5000, 7), (t, f1, 'General', 'Factory destuff', 'Non-DPD', '20', 5000, null);
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no, eta, status, delivery_type, jo_type) values (t, 'MSWC', c1, 'Sample Money', 'BL-3914', td, 'ready', 'loaded', 'Non-DPD') returning id into j1;
    insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, delivery_type) values (t, j1, 'ABCD3914001', '20GP', 'destuff') returning id into b1;
    insert into public.cfs_containers (tenant_id, job_order_id, container_no, size) values (t, j1, 'ABCD3914002', '20GP') returning id into b2;
    update public.cfs_containers set port_in_date = td - 20 where job_order_id = j1; update public.cfs_containers set cfs_in_date = td - 15 where job_order_id = j1;
    if (select string_agg(free_days::text, ',' order by container_no) from public.cfs_containers where job_order_id = j1) <> '7,10' then raise exception 'FAIL: free days by the handling line'; end if;
    -- "Edit rates" changes the free days of a line
    ln := '[{"cargo_type":"General","delivery":"Dock destuff","jo_type":"Non-DPD","size":"20","rate":5000,"free_days":5},{"cargo_type":"General","delivery":"Factory destuff","jo_type":"Non-DPD","size":"20","rate":5000,"free_days":null}]';
    select edited_at into ea from public.cfs_tariffs where id = f1;
    perform public.cfs_save_tariff(f1, false, jsonb_build_object('free_days', 12, 'storage_rate', 100, 'edited_at', ea), ln, '[]', '[]');
    if public._cfs_free_days(j1, td, '20GP', 'destuff') <> 5 or public._cfs_free_days(j1, td, '20GP', null) <> 12 or public._cfs_free_days(j1, td) <> 12 then raise exception 'FAIL: edited free days of a line'; end if;
    -- a saved day: only with a reason, in order, and it is in the history
    perform pg_temp.no(format('update cfs_containers set cfs_in_date = %L where id = %L', td - 14, b1), 'reason is needed');
    perform pg_temp.no(format('update cfs_containers set port_in_date = %L where id = %L', td - 18, b1), 'reason is needed');
    perform pg_temp.no(format('update cfs_containers set port_in_date = %L, date_reason = ''x'' where id = %L', td - 14, b1), 'cannot be after CFS IN');
    perform pg_temp.no(format('update cfs_containers set cfs_in_date = %L, date_reason = ''x'' where id = %L', td - 17, b1), 'must lie between');
    perform pg_temp.no(format('update cfs_containers set cfs_in_date = %L, date_reason = ''x'' where id = %L', td + 1, b1), 'future');
    perform pg_temp.no(format('update cfs_containers set port_in_date = null, date_reason = ''x'' where id = %L', b1), 'is in the CFS');
    update public.cfs_containers set cfs_in_date = td - 14, date_reason = 'Typed wrong' where id = b1;
    if not exists (select 1 from public.cfs_jo_events where container_id = b1 and kind = 'dates' and reason = 'Typed wrong' and from_value = (td - 15)::text and to_value = (td - 14)::text) or (select date_reason from public.cfs_containers where id = b1) is not null then raise exception 'FAIL: the correction is not in the history'; end if;
    update public.cfs_containers set cfs_in_date = null, date_reason = 'Wrong box' where id = b1; update public.cfs_containers set port_in_date = null, date_reason = 'Wrong box' where id = b1;
    if (select free_days from public.cfs_containers where id = b1) is not null then raise exception 'FAIL: free days stay after CFS IN is taken back'; end if;
    update public.cfs_containers set port_in_date = td - 20 where id = b1; update public.cfs_containers set cfs_in_date = td - 15 where id = b1; -- without a reason: nothing is saved there now
    -- a proforma: delivery date against CFS IN
    ln := '[{"description":"Handling","charge_code":"","qty":1,"rate":100.35}]';
    perform pg_temp.no(format('select cfs_save_invoice(%L, %L, %L)', jsonb_build_object('proforma_no', 'PI-3914-1', 'partner_code', 'MSWC', 'customer_id', c1, 'job_order_id', j1, 'invoice_date', td - 3, 'delivery_date', td - 16), ln, jsonb_build_array(jsonb_build_object('container_id', b1, 'container_no', 'ABCD3914001'))), 'before CFS IN: ABCD3914001');
    perform pg_temp.no(format('select cfs_save_invoice(%L, %L, ''[]'')', jsonb_build_object('proforma_no', 'PI-3914-1', 'partner_code', 'MSWC', 'customer_id', c1, 'job_order_id', j1, 'delivery_date', '2126-12-28'), ln), 'more than a year ahead');
    v1 := public.cfs_save_invoice(jsonb_build_object('proforma_no', 'PI-3914-1', 'partner_code', 'MSWC', 'customer_id', c1, 'job_order_id', j1, 'invoice_date', td - 3, 'delivery_date', td), ln, jsonb_build_array(jsonb_build_object('container_id', b1, 'container_no', 'ABCD3914001')));
    if (select round_off from public.cfs_invoices where id = v1) >= 0 then raise exception 'FAIL: this test needs an invoice rounded down'; end if;
    perform pg_temp.no(format('update cfs_containers set cfs_in_date = null, date_reason = ''x'' where id = %L', b1), 'is on an invoice');
    update public.cfs_containers set cfs_in_date = td - 14, date_reason = 'Typed wrong' where id = b1;
    if not (select needs_refresh from public.cfs_invoices where id = v1) then raise exception 'FAIL: the draft does not say that a day changed'; end if;
    perform pg_temp.ok(v1, true, null);
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, paid_how, tds_amount, advice_path) values (t, v1, td - 1, 'NEFT/RTGS', 'UTR3914', 116, 'tds', 2, 'x/advice.pdf');
    -- the tax invoice date
    perform pg_temp.no(format('select cfs_issue_invoice(%L, ''T3914/1'', ''2020-04-01'')', v1), 'before the proforma date');
    perform public.cfs_issue_invoice(v1, 'T3914/1', td);
    -- in full on a credit note, although it was rounded down; not a rupee more
    perform pg_temp.no(format('select cfs_save_note(%L, ''[{"description":"x","qty":1,"rate":101.35}]'')', jsonb_build_object('kind', 'credit', 'note_no', 'CN3914', 'reason', 'x', 'invoice_id', v1)), 'below zero');
    n1 := public.cfs_save_note(jsonb_build_object('kind', 'credit', 'note_no', 'CN3914', 'reason', 'x', 'invoice_id', v1), ln);
    update public.cfs_notes set status = 'rejected' where id = n1;
    -- cancelled: the money is an advance, the tax cut goes, the job order is open for billing
    update public.cfs_invoices set status = 'cancelled', cancel_reason = 'Wrong party' where id = v1;
    select sum(left_amount) into adv from public.cfs_advances_left() where id in (select id from public.cfs_advances where customer_id = c1 and reference = 'UTR3914');
    if adv is distinct from 116 or (select voided_at from public.cfs_receipts where invoice_id = v1) is null then raise exception 'FAIL: the money of a cancelled invoice: %', adv; end if;
    if (select invoiced from public.cfs_job_orders where id = j1) then raise exception 'FAIL: the job order stays invoiced'; end if;
    if not exists (select 1 from public.cfs_jo_events where job_order_id = j1 and detail like 'Invoice T3914/1 cancelled: 116.00 kept as advance FAD/%') then raise exception 'FAIL: the cancel is not in the history'; end if;
    if coalesce(current_setting('cfs.keep', true), '') <> '' then raise exception 'FAIL: the way in for kept money stays open'; end if;
    perform pg_temp.no(format('insert into cfs_advances (tenant_id, kind, customer_id, received_on, mode, reference, amount) values (%L, ''advance'', %L, %L, ''UPI'', ''x'', 5)', t, c1, td), 'payment advice');
    -- the advance pays the next one; cancelling that frees it again and makes no second advance
    v2 := public.cfs_save_invoice(jsonb_build_object('proforma_no', 'PI-3914-2', 'partner_code', 'MSWC', 'customer_id', c1, 'job_order_id', j1, 'invoice_date', td, 'delivery_date', td), '[{"description":"Handling","qty":1,"rate":50}]', '[]');
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, advance_id, paid_how, tds_amount) select t, v2, td, 'Advance', 'x', 59, id, 'full', 0 from public.cfs_advances where customer_id = c1 and reference = 'UTR3914';
    perform pg_temp.ok(v2, true, null); perform public.cfs_issue_invoice(v2, 'T3914/2', td);
    update public.cfs_invoices set status = 'cancelled', cancel_reason = 'Test' where id = v2;
    select sum(left_amount) into adv from public.cfs_advances_left() a where a.id in (select id from public.cfs_advances where customer_id = c1);
    if adv is distinct from 116 or (select count(*) from public.cfs_advances where customer_id = c1) <> 1 then raise exception 'FAIL: an advance after its invoice is cancelled: %', adv; end if;
    -- purchase bills
    insert into public.cfs_vendors (tenant_id, zoho_id, name) values (t, 'V3914', 'Sample Vendor 3914') returning id into ve; ln := '[{"description":"x","qty":1,"rate":100,"gst_rate":18}]';
    bl1 := public.cfs_save_bill(jsonb_build_object('bill_no', 'INV/001', 'bill_date', td, 'due_date', td, 'vendor_id', ve), ln);
    perform pg_temp.no(format('select cfs_save_bill(%L, %L)', jsonb_build_object('bill_no', 'inv-1', 'bill_date', td, 'vendor_id', ve), ln), 'already has bill INV/001');
    perform public.cfs_save_bill(jsonb_build_object('id', bl1, 'bill_no', 'INV-001', 'bill_date', td, 'vendor_id', ve), ln); perform public.cfs_save_bill(jsonb_build_object('bill_no', 'INV/002', 'bill_date', td, 'vendor_id', ve), ln);
    perform pg_temp.no(format('select cfs_save_bill(%L, %L)', jsonb_build_object('bill_no', 'A9', 'bill_date', td, 'due_date', td - 1, 'vendor_id', ve), ln), 'due date cannot be before');
    perform pg_temp.no(format('select cfs_save_bill(%L, %L)', jsonb_build_object('bill_no', 'A9', 'bill_date', td + 1, 'vendor_id', ve), ln), 'future');
    perform pg_temp.no(format('select cfs_save_bill(%L, ''[{"description":"x","qty":1,"rate":100,"gst_rate":-18}]'')', jsonb_build_object('bill_no', 'A9', 'bill_date', td, 'vendor_id', ve)), 'cannot be more than 18');
  end;
  -- 3915: human errors
  declare c1 uuid; ve uuid; vs uuid; vo uuid; j1 uuid; j2 uuid; j3 uuid; b1 uuid; b2 uuid; b3 uuid; l1 uuid; l2 uuid; v1 uuid; bl uuid; ln jsonb := '[{"description":"Handling","charge_code":"","qty":1,"rate":100}]'; o text;
  begin
    insert into public.cfs_customers (tenant_id, zoho_id, name) values (t, 'T3915', 'Sample Importer 3915') returning id into c1;
    insert into public.cfs_vessels (tenant_id, name) values (t, 'SAMPLE SHIP 3915') returning id into vs;
    insert into public.cfs_voyages (tenant_id, vessel_id, voyage, eta) values (t, vs, '1W', td + 5) returning id into vo;
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, hbl_no, source, jo_type, voyage_id, packages, delivery) values (t, 'MSWC', c1, 'HBL3915A', 'BL', 'DPD', vo, 100, 'partial') returning id into j1;
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, hbl_no, source, jo_type, voyage_id) values (t, 'MSWC', c1, 'HBL3915B', 'BL', 'DPD', vo) returning id into j2;
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, hbl_no, source, jo_type, voyage_id) values (t, 'MSWC', c1, 'HBL3915C', 'BL', 'DPD', vo) returning id into j3;
    insert into public.cfs_containers (tenant_id, job_order_id, container_no) values (t, j1, 'ABCD3915001') returning id into b1; insert into public.cfs_containers (tenant_id, job_order_id, container_no) values (t, j3, 'ABCD3915003') returning id into b3;
    -- boxes: twice, below zero, taken off
    perform pg_temp.no(format('insert into cfs_containers (tenant_id, job_order_id, container_no) values (%L, %L, ''abcd 3915001'')', t, j1), 'on this job order already');
    perform pg_temp.no(format('update cfs_containers set weight = -5 where id = %L', b1), 'below zero'); perform pg_temp.no(format('update cfs_job_orders set weight = -5 where id = %L', j1), 'below zero');
    insert into public.cfs_containers (tenant_id, job_order_id, container_no) values (t, j1, 'ABCD3915002') returning id into b2;
    perform pg_temp.no(format('select cfs_box_remove(%L, '' '')', b2), 'reason is needed'); perform public.cfs_box_remove(b2, 'Typed by mistake');
    if exists (select 1 from public.cfs_containers where id = b2) or not exists (select 1 from public.cfs_jo_events where job_order_id = j1 and detail = 'Container ABCD3915002 taken off this job order' and reason = 'Typed by mistake') then raise exception 'FAIL: a box taken off'; end if;
    update public.cfs_containers set port_in_date = td - 1 where id = b3; perform pg_temp.no(format('select cfs_box_remove(%L, ''x'')', b3), 'has arrived already');
    -- RMS off: customs is open again; a box cleared by hand stays cleared
    update public.cfs_containers set rms = true where id = b1; select customs_status into o from public.cfs_containers where id = b1; if o <> 'Cleared' then raise exception 'FAIL: RMS does not clear'; end if;
    update public.cfs_containers set rms = false where id = b1; select customs_status into o from public.cfs_containers where id = b1; if o <> 'Pending' then raise exception 'FAIL: RMS off leaves %', o; end if;
    update public.cfs_containers set customs_status = 'Cleared' where id = b1; update public.cfs_containers set seal_no = 'S1' where id = b1; select customs_status into o from public.cfs_containers where id = b1; if o <> 'Cleared' then raise exception 'FAIL: cleared by hand'; end if;
    -- lots against the BL
    insert into public.cfs_lots (tenant_id, job_order_id, lot_no, packages) values (t, j1, 1, 60) returning id into l1;
    perform pg_temp.no(format('insert into cfs_lots (tenant_id, job_order_id, lot_no, packages) values (%L, %L, 2, 41)', t, j1), 'can have 40 at most');
    insert into public.cfs_lots (tenant_id, job_order_id, lot_no, packages) values (t, j1, 2, 40) returning id into l2;
    perform pg_temp.no(format('update cfs_lots set packages = 61 where id = %L', l1), '60 at most'); update public.cfs_lots set packages = 50 where id = l1; perform pg_temp.no(format('update cfs_lots set packages = 0 where id = %L', l1), 'above zero');
    update public.cfs_containers set lot_id = l2 where id = b1; perform public.cfs_lot_remove(l2);
    if (select lot_id from public.cfs_containers where id = b1) is not null or exists (select 1 from public.cfs_lots where id = l2) then raise exception 'FAIL: a lot removed'; end if;
    insert into public.cfs_noc (tenant_id, job_order_id, lot_id, noc_no) values (t, j1, l1, 'NOC3915'); perform pg_temp.no(format('update cfs_lots set packages = 20 where id = %L', l1), 'NOC NOC3915 is made'); perform pg_temp.no(format('select cfs_lot_remove(%L)', l1), 'was made for lot 1');
    -- papers
    perform pg_temp.no(format('update cfs_job_orders set boe_no = ''abc'' where id = %L', j1), 'is not a Bill of Entry number'); perform pg_temp.no(format('update cfs_job_orders set ooc_date = %L where id = %L', td + 1, j1), 'Out of Charge date cannot be in the future');
    perform pg_temp.no(format('update cfs_job_orders set boe_date = ''2006-12-28'' where id = %L', j1), 'two years back'); perform pg_temp.no(format('update cfs_job_orders set do_date = %L, do_validity = %L where id = %L', td, td - 1, j1), 'cannot end');
    update public.cfs_job_orders set boe_no = '1234567', boe_date = td - 1, do_no = 'DO/77-A', do_date = td, do_validity = td + 5, ooc_no = 'OOC 12', ooc_date = td where id = j1;
    perform pg_temp.no(format('update cfs_job_orders set ooc_date = %L where id = %L', td - 2, j1), 'before the Bill of Entry');
    -- one voyage, three job orders: changed on one, told on all; the one whose box is at the port keeps its ETA
    delete from public.cfs_jo_events where kind = 'voyage_sync' and job_order_id in (j1, j2, j3);
    update public.cfs_job_orders set eta = td + 9, igm_no = 'IGM39' where id = j1;
    select string_agg(eta || ' ' || igm_no, ',' order by hbl_no) into o from public.cfs_job_orders where id in (j1, j2, j3); if o <> (td + 9) || ' IGM39,' || (td + 9) || ' IGM39,' || (td + 5) || ' IGM39' then raise exception 'FAIL: voyage to job orders: %', o; end if;
    select string_agg(detail || '|' || from_value || '|' || to_value, E'\n' order by detail) into o from public.cfs_jo_events where kind = 'voyage_sync' and job_order_id in (j2);
    if o is distinct from 'SAMPLE SHIP 3915 1W changed on job order ' || (select jo_no from public.cfs_job_orders where id = j1) || '|ETA ' || to_char(td + 5, 'DD/MM/YYYY') || ', IGM blank|ETA ' || to_char(td + 9, 'DD/MM/YYYY') || ', IGM IGM39' then raise exception 'FAIL: voyage history: %', o; end if;
    if (select count(*) from public.cfs_jo_events where kind = 'voyage_sync' and job_order_id in (j1, j2, j3)) <> 3 then raise exception 'FAIL: not one history line each'; end if;
    update public.cfs_job_orders set igm_no = 'IGM40' where id = j3; if (select eta || ' ' || igm_no from public.cfs_voyages where id = vo) is distinct from (td + 9) || ' IGM40' then raise exception 'FAIL: an old ETA went back to the voyage'; end if;
    update public.cfs_voyages set eta = td + 10 where id = vo; if not exists (select 1 from public.cfs_jo_events where job_order_id = j1 and detail like '%changed on Vessels and voyages') then raise exception 'FAIL: changed in the master'; end if;
    -- payments
    v1 := public.cfs_save_invoice(jsonb_build_object('proforma_no', 'PI-3915-1', 'partner_code', 'MSWC', 'customer_id', c1, 'job_order_id', j1, 'invoice_date', td, 'delivery_date', td), ln, '[]'); perform pg_temp.ok(v1, true, null);
    perform pg_temp.no(format('insert into cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, paid_how, tds_amount, advice_path) values (%L, %L, %L, ''UPI'', ''U39'', 10, ''full'', 0, ''x'')', t, v1, td - 1), 'before the job order and the proforma');
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, paid_how, tds_amount, advice_path) values (t, v1, td, 'NEFT/RTGS', 'UTR-0039', 10, 'full', 0, 'x');
    perform pg_temp.no(format('insert into cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, paid_how, tds_amount, advice_path) values (%L, %L, %L, ''UPI'', ''utr 39'', 10, ''full'', 0, ''x'')', t, v1, td), 'already recorded on this invoice');
    insert into public.cfs_advances (tenant_id, kind, customer_id, received_on, mode, reference, amount, advice_path) values (t, 'advance', c1, td, 'UPI', 'ADV39', 5, 'x'), (t, 'deposit', c1, td, 'UPI', 'ADV39', 5, 'x');
    perform pg_temp.no(format('insert into cfs_advances (tenant_id, kind, customer_id, received_on, mode, reference, amount, advice_path) values (%L, ''advance'', %L, %L, ''UPI'', ''adv-39'', 5, ''x'')', t, c1, td), 'already saved as FAD/');
    perform pg_temp.no(format('insert into cfs_advances (tenant_id, kind, customer_id, received_on, mode, reference, amount, advice_path) values (%L, ''advance'', %L, ''2020-01-01'', ''UPI'', ''z9'', 5, ''x'')', t, c1), 'more than a year back');
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, paid_how, tds_amount, advice_path) values (t, v1, td, 'NEFT/RTGS', 'UTR40', (select total - 10 from public.cfs_invoices where id = v1), 'full', 0, 'x'); perform public.cfs_issue_invoice(v1, 'T3915/1', td);
    -- notes
    perform pg_temp.no(format('select cfs_save_note(%L, %L)', jsonb_build_object('kind', 'credit', 'note_no', 'FED/CN/MSW26-27/0001', 'reason', 'x', 'invoice_id', v1), ln), 'at most 16 characters'); perform pg_temp.no(format('select cfs_save_note(%L, %L)', jsonb_build_object('kind', 'credit', 'note_no', 'CN39', 'note_date', td + 1, 'reason', 'x', 'invoice_id', v1), ln), 'in the future');
    perform pg_temp.no(format('select cfs_save_note(%L, %L)', jsonb_build_object('kind', 'debit', 'note_no', 'DN39', 'note_date', td - 1, 'reason', 'x', 'invoice_id', v1), ln), 'before the invoice');
    -- a vendor payment
    insert into public.cfs_vendors (tenant_id, zoho_id, name) values (t, 'V3915', 'Sample Vendor 3915') returning id into ve; bl := public.cfs_save_bill(jsonb_build_object('bill_no', 'B39', 'bill_date', td, 'vendor_id', ve), ln); perform set_config('session_replication_role', 'replica', true); update public.cfs_bills set status = 'approved' where id = bl; perform set_config('session_replication_role', 'origin', true);
    insert into public.cfs_bill_payments (tenant_id, bill_id, paid_on, mode, reference, amount) values (t, bl, td, 'NEFT/RTGS', 'OUT39', 10);
    perform pg_temp.no(format('insert into cfs_bill_payments (tenant_id, bill_id, paid_on, mode, reference, amount) values (%L, %L, %L, ''UPI'', ''out-39'', 10)', t, bl, td), 'already recorded on this bill');
  end;
  -- 3916: the approval of a proforma
  declare i1 uuid; i2 uuid; q uuid; q2 uuid; o jsonb; c1 uuid; ln jsonb := '[{"description":"Handling","qty":1,"rate":1000}]'; h jsonb; b1 uuid := '2aee237f-6dc4-4a4a-8fc6-4d77839cd579'; b2 uuid := '382a6c3e-8622-4176-918b-1bd65edb3c9b';
    k text := 'cfs.invoices.view,cfs.invoices.use,cfs.approvals.view,cfs.approvals.use';
  begin
    set constraints all immediate; set constraints all deferred;
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    insert into public.cfs_customers (tenant_id, zoho_id, name, state) values (t, 'T3916', 'Sample Importer 3916', 'Maharashtra') returning id into c1;
    h := jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'PI-3916-1', 'customer_id', c1, 'invoice_date', td);
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true), set_config('t.keys', k, true);
    i1 := public.cfs_save_invoice(h, ln); i2 := public.cfs_save_invoice(h || '{"proforma_no":"PI-3916-2"}', '[{"description":"Free","qty":1,"rate":0}]');
    if public.cfs_proforma_states()->'rows' @> jsonb_build_array(jsonb_build_object('invoice_id', i1, 'status', 'Waiting')) or (public.cfs_proforma_states()->>'approver')::boolean then raise exception 'FAIL: waits before it is sent'; end if;
    perform pg_temp.no(format('select cfs_proforma_send(%L)', i2), 'zero');
    q := public.cfs_proforma_send(i1, ' please check '); perform pg_temp.no(format('select cfs_proforma_send(%L)', i1), 'waiting for approval already');
    if not public.cfs_proforma_states()->'rows' @> jsonb_build_array(jsonb_build_object('invoice_id', i1, 'status', 'Waiting', 'cfs', 'MSWC')) then raise exception 'FAIL: does not wait'; end if;
    -- the maker with the approvals tick, and an Admin who is not an approver, cannot decide
    o := public.cfs_proforma_approvals(i1)->0;
    if (o->>'for_me')::boolean or o->>'sent_note' <> 'please check' or jsonb_array_length(o->'people') <> 2 or not (o->>'sent_by_me')::boolean then raise exception 'FAIL: the request: %', o; end if;
    perform pg_temp.no(format('select cfs_proforma_decide(%L, true, null, %L)', q, o->>'seen'), 'Only Capt. Sample Approver or Second Approver can');
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true); perform pg_temp.no(format('select cfs_proforma_decide(%L, true, null, %L)', q, o->>'seen'), 'Only Capt. Sample Approver or Second Approver can');
    -- rejected by the second one, no reason needed; sent again; the first approves; the other is told it is done
    perform set_config('t.uid', b2::text, true);
    if not (public.cfs_proforma_approvals(i1)->0->>'for_me')::boolean or not (public.cfs_proforma_states()->>'approver')::boolean then raise exception 'FAIL: not on the list of the approver'; end if;
    perform pg_temp.no(format('select cfs_proforma_decide(%L, true, null, ''x'')', q), 'not the one you opened');
    o := public.cfs_proforma_decide(q, false, null, o->>'seen'); if o->>'result' <> 'rejected' or (select approve_note from public.cfs_invoices where id = i1) <> 'No reason was given.' then raise exception 'FAIL: rejected'; end if;
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true);
    perform public.cfs_save_invoice(h || jsonb_build_object('id', i1), '[{"description":"Handling","qty":1,"rate":1200}]'); set constraints all immediate; set constraints all deferred;
    q2 := public.cfs_proforma_send(i1); o := public.cfs_proforma_approvals(i1)->0;
    if o->>'id' <> q2::text or (o->'before'->'said'->'lines'->0->>'rate')::numeric <> 1000 or (o->'said'->'lines'->0->>'rate')::numeric <> 1200 then raise exception 'FAIL: what changed: %', o; end if;
    perform set_config('t.uid', b1::text, true), set_config('t.admin', '1', true);
    if public.cfs_proforma_decide(q2, true, 'ok', o->>'seen')->>'result' <> 'approved' then raise exception 'FAIL: approved'; end if; set constraints all immediate; set constraints all deferred;
    if (select approved_by_name || (approved_at is not null) from public.cfs_invoices where id = i1) <> 'Capt. Sample Approvertrue' then raise exception 'FAIL: the approval is not on the proforma'; end if;
    perform set_config('t.uid', b2::text, true); o := public.cfs_proforma_decide(q2, false, null, o->>'seen');
    if o->>'result' <> 'closed' or o->>'message' not like 'Capt. Sample Approver has approved it already%' or (select approved_at from public.cfs_invoices where id = i1) is null then raise exception 'FAIL: the second answer counts: %', o; end if;
    if (public.cfs_proforma_approvals(i1)->0->>'for_me')::boolean then raise exception 'FAIL: still on the list of the other'; end if;
    -- paid on it: still approved. A change to it: not approved any more
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, paid_how, tds_amount, advice_path) values (t, i1, td, 'UPI', 'U3916', 10, 'full', 0, 'x'); set constraints all immediate; set constraints all deferred;
    if (select status from public.cfs_invoice_approvals where id = q2) <> 'Approved' then raise exception 'FAIL: a payment takes the approval away'; end if;
    update public.cfs_invoices set remarks = 'changed past the form' where id = i1; set constraints all immediate; set constraints all deferred;
    if (select status from public.cfs_invoice_approvals where id = q2) <> 'Changed' or (select approved_at from public.cfs_invoices where id = i1) is not null then raise exception 'FAIL: changed and still approved'; end if;
    -- waiting, saved with other figures: closed. Saved with the same: still waits. Taken back, and deleted
    perform public.cfs_save_invoice(h || '{"proforma_no":"PI-3916-2"}' || jsonb_build_object('id', i2), ln); q := public.cfs_proforma_send(i2);
    perform public.cfs_save_invoice(h || '{"proforma_no":"PI-3916-2"}' || jsonb_build_object('id', i2), ln); set constraints all immediate; set constraints all deferred;
    if (select status from public.cfs_invoice_approvals where id = q) <> 'Waiting' then raise exception 'FAIL: saved without a change'; end if;
    perform public.cfs_save_invoice(h || '{"proforma_no":"PI-3916-2"}' || jsonb_build_object('id', i2), '[{"description":"Handling","qty":2,"rate":1000}]'); set constraints all immediate; set constraints all deferred;
    if (select status from public.cfs_invoice_approvals where id = q) <> 'Changed' then raise exception 'FAIL: a change while it waits'; end if;
    if public.cfs_proforma_decide(q, true, null, 'x')->>'result' <> 'closed' then raise exception 'FAIL: decided after a change'; end if;
    q := public.cfs_proforma_send(i2); perform public.cfs_proforma_take_back(q); perform pg_temp.no(format('select cfs_proforma_take_back(%L)', q), 'not waiting any more');
    q := public.cfs_proforma_send(i2); perform public.cfs_delete_invoice(i2, 'x'); set constraints all immediate; set constraints all deferred;
    if (select status from public.cfs_invoice_approvals where id = q) <> 'Withdrawn' then raise exception 'FAIL: a deleted one waits'; end if;
    -- who approves: Admins only, by an Admin only; a suspended one does not count
    perform pg_temp.no(format('select cfs_approvers_set(array[%L]::uuid[])', acc), 'active Admin'); perform pg_temp.no('select cfs_approvers_set(''{}'')', 'at least one');
    update public.profiles set status = 'Suspended' where id = b1; if jsonb_array_length(public.cfs_approvers_info()->'approvers') <> 1 then raise exception 'FAIL: a suspended approver'; end if; update public.profiles set status = 'Active' where id = b1;
    perform public.cfs_approvers_set(array[b2]); if public.cfs_approvers_info()->'approvers'->0->>'name' <> 'Second Approver' or jsonb_array_length(public.cfs_approvers_info()->'admins') < 2 then raise exception 'FAIL: approvers set'; end if;
    perform set_config('t.uid', b1::text, true); q := public.cfs_proforma_send(i1); perform pg_temp.no(format('select cfs_proforma_decide(%L, true, null, null)', q), 'Only Second Approver can');
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true); perform pg_temp.no(format('select cfs_approvers_set(array[%L]::uuid[])', b1), 'Only an Admin');
    -- the yard sees nothing; nobody reaches the tables; another company has nothing
    perform set_config('t.uid', ops::text, true), set_config('t.keys', k_ops, true);
    perform pg_temp.no('select cfs_proforma_approvals()', 'Not allowed'); perform pg_temp.no(format('select cfs_proforma_send(%L)', i1), 'Only someone who makes'); if jsonb_array_length(public.cfs_proforma_states()->'rows') <> 0 then raise exception 'FAIL: the yard sees them'; end if;
    set local role authenticated; perform pg_temp.no('select 1 from cfs_invoice_approvals', 'permission denied'); perform pg_temp.no('update cfs_approvers set sort = 1', 'permission denied'); reset role;
    perform set_config('t.uid', b2::text, true), set_config('t.admin', '1', true), set_config('t.tenant', (select id::text from public.tenants where company_kind = 'rks'), true);
    perform pg_temp.no('select cfs_proforma_approvals()', 'Not allowed'); perform pg_temp.no(format('select cfs_proforma_decide(%L, true, null, null)', q), 'Only an approver'); perform set_config('t.tenant', '', true);
  end;
  -- 3917: purchase bills and sales invoices linked
  declare j1 uuid; j2 uuid; ca uuid; cb uuid; i1 uuid; i2 uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; o jsonb; ln jsonb := '[{"description":"Transport","qty":1,"rate":900}]'; m text;
    n_links text := 'select count(*) from public.cfs_bill_sales where not off and bill_id = $1 and invoice_id = $2'; got int;
  begin
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    insert into public.cfs_job_orders (tenant_id, partner_code) values (t, 'MSWC') returning id into j1; insert into public.cfs_job_orders (tenant_id, partner_code) values (t, 'MSWC') returning id into j2;
    insert into public.cfs_containers (tenant_id, job_order_id, container_no, size) values (t, j1, 'ABCD3917001', '20GP') returning id into ca; insert into public.cfs_containers (tenant_id, job_order_id, container_no, size) values (t, j1, 'ABCD3917002', '20GP') returning id into cb;
    -- the bill first: it waits for its sale, and is linked when the first sales invoice comes
    b1 := public.cfs_save_bill(jsonb_build_object('bill_no', 'B-3917-1', 'bill_date', td, 'vendor_name', 'Sample Transporter', 'job_order_id', j1), ln); set constraints all immediate; set constraints all deferred;
    if not public.cfs_link_gaps()->'no_sale' @> jsonb_build_array(jsonb_build_object('id', b1)) then raise exception 'FAIL: a bill without a sale is not said'; end if;
    insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, proforma_no, invoice_date, job_order_id, customer_name, status) values (t, 'MSWC', 'PI-3917-1', 'PI-3917-1', td, j1, 'Sample Importer', 'draft') returning id into i1;
    insert into public.cfs_invoice_containers (tenant_id, invoice_id, sr, container_id, container_no) values (t, i1, 1, ca, 'ABCD3917001'); set constraints all immediate; set constraints all deferred;
    execute n_links into got using b1, i1; if got <> 1 then raise exception 'FAIL: not linked by itself'; end if;
    if public.cfs_link_gaps()->'no_sale' @> jsonb_build_array(jsonb_build_object('id', b1)) then raise exception 'FAIL: still said to have no sale'; end if;
    -- a second lot: the containers on the bill decide; a bill without containers is left to a person
    insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, proforma_no, invoice_date, job_order_id, customer_name, status) values (t, 'MSWC', 'PI-3917-2', 'PI-3917-2', td, j1, 'Sample Importer', 'draft') returning id into i2;
    insert into public.cfs_invoice_containers (tenant_id, invoice_id, sr, container_id, container_no) values (t, i2, 1, cb, 'ABCD3917002');
    b2 := public.cfs_save_bill(jsonb_build_object('bill_no', 'B-3917-2', 'bill_date', td, 'vendor_name', 'Sample Transporter', 'job_order_id', j1), jsonb_build_array(ln->0 || jsonb_build_object('container_id', cb, 'container_no', 'ABCD3917002')));
    b3 := public.cfs_save_bill(jsonb_build_object('bill_no', 'B-3917-3', 'bill_date', td, 'vendor_name', 'Sample Transporter', 'job_order_id', j1), ln); set constraints all immediate; set constraints all deferred;
    execute n_links into got using b2, i2; if got <> 1 then raise exception 'FAIL: not linked by its container'; end if;
    execute n_links into got using b2, i1; if got <> 0 then raise exception 'FAIL: linked to the other lot'; end if;
    if exists (select 1 from public.cfs_bill_sales where bill_id = b3) then raise exception 'FAIL: guessed between two lots'; end if;
    o := public.cfs_bill_links(i2, null); if jsonb_array_length(o) <> 1 or o->0->>'bill_no' <> 'B-3917-2' or not (o->0->>'auto')::boolean or o->0->>'invoice_no' <> 'PI-3917-2' or (o->0->'lines'->0->>'amount')::numeric <> 900 then raise exception 'FAIL: the list: %', o; end if;
    if jsonb_array_length(public.cfs_bill_link_choices(i2, null)) < 2 or public.cfs_bill_link_choices(i2, null)::text like '%B-3917-2"%' then raise exception 'FAIL: what can be linked'; end if;
    if jsonb_array_length(public.cfs_bill_link_choices(null, b3)) <> 2 then raise exception 'FAIL: the sales a bill can go to'; end if;
    -- by hand, and unlinked by hand stays unlinked
    m := public.cfs_bill_link_set(b3, i1, true); if m <> 'Bill B-3917-3 is linked to PI-3917-1.' then raise exception 'FAIL: said: %', m; end if;
    perform public.cfs_bill_link_set(b1, i1, false); update public.cfs_bills set status = 'approved' where id = b1; set constraints all immediate; set constraints all deferred;
    execute n_links into got using b1, i1; if got <> 0 then raise exception 'FAIL: linked again by itself'; end if;
    -- a bill with no job order goes onto the job order of the sale; one of another job order does not go
    b4 := public.cfs_save_bill(jsonb_build_object('bill_no', 'B-3917-4', 'bill_date', td, 'vendor_name', 'Sample Transporter'), ln); m := public.cfs_bill_link_set(b4, i1, true); set constraints all immediate; set constraints all deferred;
    if m not like '%It is on job order%' or (select job_order_id from public.cfs_bills where id = b4) <> j1 then raise exception 'FAIL: the job order of the bill: %', m; end if;
    execute n_links into got using b4, i1; if got <> 1 then raise exception 'FAIL: the link went with the job order'; end if;
    update public.cfs_bills set job_order_id = j2 where id = b4; set constraints all immediate; set constraints all deferred;
    if exists (select 1 from public.cfs_bill_sales where bill_id = b4) then raise exception 'FAIL: linked to a sale of another job order'; end if;
    perform pg_temp.no(format('select cfs_bill_link_set(%L, %L, true)', b4, i1), 'is on another job order');
    -- a cancelled sale lets its bills go
    update public.cfs_invoices set deleted_at = now() where id = i2; set constraints all immediate; set constraints all deferred;
    execute n_links into got using b2, i1; if got <> 1 or exists (select 1 from public.cfs_bill_sales where invoice_id = i2) then raise exception 'FAIL: a deleted proforma keeps its bill'; end if;
    -- the yard sees no purchase bill and links none; nobody reaches the table; another company has nothing
    perform set_config('t.uid', ops::text, true), set_config('t.admin', '', true), set_config('t.keys', k_ops, true);
    if jsonb_array_length(public.cfs_bill_links()) + jsonb_array_length(public.cfs_bill_link_choices(i1, null)) + jsonb_array_length(public.cfs_link_gaps()->'no_sale') <> 0 then raise exception 'FAIL: the yard sees purchase bills'; end if;
    perform pg_temp.no(format('select cfs_bill_link_set(%L, %L, true)', b1, i1), 'may not link');
    set local role authenticated; perform pg_temp.no('select 1 from cfs_bill_sales', 'permission denied'); reset role;
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true), set_config('t.tenant', (select id::text from public.tenants where company_kind = 'rks'), true);
    if jsonb_array_length(public.cfs_bill_links()) <> 0 then raise exception 'FAIL: another company sees the links'; end if;
    perform pg_temp.no(format('select cfs_bill_link_set(%L, %L, true)', b1, i1), 'may not link'); perform set_config('t.tenant', '', true);
  end;

  -- 3918: GST is 5 or 18 in total, and a credit note is decided by an Admin
  declare n1 uuid; n2 uuid; c1 uuid := (select id from public.cfs_customers where tenant_id = t and zoho_id = 'T3914'); j1 uuid := (select id from public.cfs_job_orders where tenant_id = t and mbl_no = 'BL-3914'); begin
    perform pg_temp.no(format('insert into cfs_charges (tenant_id, code, name, gst_rate) values (%L, ''x_big'', ''BIG'', 28)', t), '5% or 18%');
    perform pg_temp.no(format('update cfs_charges set gst_rate = 12 where tenant_id = %L and code = ''handling''', t), '5% or 18%');
    insert into public.cfs_charges (tenant_id, code, name, gst_rate) values (t, 'x_five', 'SAMPLE FIVE', 5);
    insert into public.cfs_charges (tenant_id, code, name) values (t, 'x_3918', 'SAMPLE 3918');
    -- a line at 5 and a line at 18 on one proforma and on one purchase bill; the server takes the invoice rate from the charge, whatever the screen sends
    n1 := public.cfs_save_invoice(jsonb_build_object('proforma_no', 'PI-3918-1', 'partner_code', 'MSWC', 'customer_id', c1, 'job_order_id', j1, 'invoice_date', td, 'delivery_date', td), '[{"charge_code":"x_five","description":"SAMPLE FIVE","qty":1,"rate":1000,"gst_rate":18},{"charge_code":"handling","description":"Handling","qty":1,"rate":2000}]', '[]');
    if (select round(cgst + sgst + igst, 2) from public.cfs_invoices where id = n1) is distinct from 410.00 or (select string_agg(gst_rate::int::text, ',' order by sr) from public.cfs_invoice_lines where invoice_id = n1) is distinct from '5,18' then raise exception 'FAIL: 3918 mixed GST on a proforma'; end if;
    n2 := public.cfs_save_bill(jsonb_build_object('bill_no', 'B/3918', 'bill_date', td, 'vendor_id', (select id from public.cfs_vendors where tenant_id = t and zoho_id = 'V3914')), '[{"description":"x","qty":1,"rate":1000,"gst_rate":5},{"description":"y","qty":1,"rate":1000,"gst_rate":18}]');
    if (select round(total - subtotal, 2) from public.cfs_bills where id = n2) is distinct from 230.00 then raise exception 'FAIL: 3918 mixed GST on a bill'; end if;
    perform pg_temp.no(format('select cfs_save_bill(%L, ''[{"description":"x","qty":1,"rate":100,"gst_rate":28}]'')', jsonb_build_object('bill_no', 'B/3918-2', 'bill_date', td, 'vendor_id', (select id from public.cfs_vendors where tenant_id = t and zoho_id = 'V3914'))), 'cannot be more than 18');
    update public.cfs_charges set name = 'SAMPLE 3918 B', gst_rate = 18 where tenant_id = t and code = 'x_3918';
    insert into public.cfs_notes (tenant_id, kind, note_no, note_date, amount, gst, reason, created_by) values (t, 'credit', 'CN-3918-1', td, 100, 18, 'Rate difference', adm) returning id into n1;
    insert into public.cfs_notes (tenant_id, kind, note_no, note_date, amount, gst, reason, created_by) values (t, 'debit', 'DN-3918-1', td, 100, 18, 'Extra days', adm) returning id into n2;
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true), set_config('t.keys', k_acc || ',cfs.approvals.use', true);
    perform pg_temp.no(format('update cfs_notes set status = ''approved'' where id = %L', n1), 'by an Admin');
    perform pg_temp.no(format('update cfs_notes set status = ''rejected'' where id = %L', n1), 'by an Admin');
    update public.cfs_notes set status = 'approved' where id = n2;
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    update public.cfs_notes set status = 'approved' where id = n1;
    if (select count(*) from public.cfs_notes where id in (n1, n2) and status = 'approved') <> 2 then raise exception 'FAIL: the two notes'; end if;
  end;

  -- 3919: the list of every box in the CFS says the same as the job order view, and only people of this company with the right get it
  declare all_ jsonb; begin
    all_ := public.cfs_out_check_all(td);
    if (select count(*) from jsonb_object_keys(all_)) <> (select count(*) from public.cfs_containers c join public.cfs_job_orders o on o.id = c.job_order_id where c.tenant_id = t and c.cfs_in_date is not null and c.cfs_out_date is null and o.cancelled_at is null) then raise exception 'FAIL: 3919 count'; end if;
    if exists (select 1 from jsonb_each(all_) e join public.cfs_containers c on c.id = e.key::uuid join lateral public.cfs_out_check(c.job_order_id, td) k on k.container_id = c.id where to_jsonb(k.missing) <> e.value) then raise exception 'FAIL: 3919 differs from the job order view'; end if;
    if all_ = '{}' then raise exception 'FAIL: 3919 has no box to compare'; end if;
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true), set_config('t.keys', 'cfs.invoices.view', true);
    perform pg_temp.no('select cfs_out_check_all()', 'Not allowed');
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true), set_config('t.tenant', (select id::text from public.tenants where company_kind = 'rks'), true);
    perform pg_temp.no('select cfs_out_check_all()', 'Not allowed'); perform set_config('t.tenant', '', true);
  end;

  -- 3920: the TDS declaration: read against our format and the invoice, late after 3 days, and then the tax invoice of the next job order waits
  declare c1 uuid; c2 uuid; j1 uuid; j2 uuid; i1 uuid; i2 uuid; i3 uuid; r1 uuid; pg jsonb := '{"head":200,"sign":170,"stamp":170}'; v jsonb; p text; r record; n int := 0;
    ln jsonb := '[{"description":"Handling","charge_code":"handling","qty":1,"rate":1000}]';
  begin
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true), set_config('t.tenant', '', true);
    perform public.cfs_approvers_set(array['2aee237f-6dc4-4a4a-8fc6-4d77839cd579']::uuid[]);
    insert into public.cfs_customers (tenant_id, zoho_id, name, gstin, pan, state, payment_terms) values (t, 'T3920', 'Sample Tds Importer', '27AAAPL1234C1Z5', 'AAAPL1234C', 'Maharashtra', 0) returning id into c1;
    insert into public.cfs_customers (tenant_id, zoho_id, name, gstin, state, payment_terms) values (t, 'T3920B', 'Sample Tds Importer Pune', '27AAAPL1234C2Z4', 'Maharashtra', 0) returning id into c2; -- the same PAN, only in the GSTIN
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no) values (t, 'MSWC', c1, 'Sample Tds Importer', 'BL-3920-1') returning id into j1;
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no) values (t, 'MSWC', c2, 'Sample Tds Importer Pune', 'BL-3920-2') returning id into j2;
    i1 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'PI-3920-1', 'customer_id', c1, 'job_order_id', j1, 'invoice_date', td), ln, '[]'); perform pg_temp.ok(i1, true);
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, tds_amount, advice_path, paid_how, tds_letter_path) values (t, i1, td, 'UPI', 'U3920', 1160, 20, 'x/a.pdf', 'tds', 'x/unread.pdf') returning id into r1;
    if (select tds_letter_path from public.cfs_receipts where id = r1) is not null then raise exception 'FAIL: 3920 a payment brought its own declaration'; end if;
    v := public.cfs_tds_pending(); if not v @> jsonb_build_array(jsonb_build_object('id', i1, 'no', 'PI-3920-1', 'tds', 20, 'due', null)) then raise exception 'FAIL: 3920 pending on a proforma: %', v; end if;
    -- not needed for its own tax invoice
    perform public.cfs_issue_invoice(i1, 'T/3920/1', td);
    if (select issued_at from public.cfs_invoices where id = i1) is null then raise exception 'FAIL: 3920 when it was made'; end if;
    if not public.cfs_tds_pending() @> jsonb_build_array(jsonb_build_object('id', i1, 'no', 'T/3920/1', 'due', td + 3)) then raise exception 'FAIL: 3920 the due day'; end if;
    perform pg_temp.no(format('update cfs_invoices set issued_at = now() + interval ''9 days'' where id = %L', i1), 'cannot be changed');
    v := public.cfs_tds_format(i1); if v->'invoices'->0->>'pan' <> 'AAAPL1234C' or (v->'invoices'->0->>'rate')::numeric <> 2 or (v->'invoices'->0->>'total')::numeric <> 1180 then raise exception 'FAIL: 3920 the format: %', v; end if;
    -- on the third day the next one still goes; from the fourth it waits, for the same PAN too; the proforma does not
    i3 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'PI-3920-3', 'customer_id', c1, 'job_order_id', j1, 'invoice_date', td), ln, '[]'); perform pg_temp.ok(i3, true);
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, tds_amount, advice_path, paid_how) values (t, i3, td, 'UPI', 'U3920C', 1180, 0, 'x/a.pdf', 'full');
    set local session_replication_role = replica; update public.cfs_invoices set issued_at = now() - interval '3 days' where id = i1; set local session_replication_role = origin;
    i2 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'PI-3920-2', 'customer_id', c2, 'job_order_id', j2, 'invoice_date', td), ln, '[]'); if public.cfs_tds_hold(i2) <> '[]' then raise exception 'FAIL: 3920 held on the third day'; end if;
    set local session_replication_role = replica; update public.cfs_invoices set issued_at = now() - interval '4 days' where id = i1; set local session_replication_role = origin;
    if not public.cfs_tds_hold(i2) @> jsonb_build_array(jsonb_build_object('id', i1, 'no', 'T/3920/1')) or public.cfs_tds_hold(i3) <> '[]' then raise exception 'FAIL: 3920 what holds it'; end if;
    perform pg_temp.ok(i2, true); insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, reference, amount, tds_amount, advice_path, paid_how) values (t, i2, td, 'UPI', 'U3920B', 1180, 0, 'x/a.pdf', 'full');
    perform pg_temp.no(format('select cfs_issue_invoice(%L, ''T/3920/2'', %L)', i2, td), 'not received within 3 days of the tax invoice: T/3920/1');
    perform public.cfs_issue_invoice(i3, 'T/3920/3', td); -- the same job order goes on
    -- what is refused, and why
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true), set_config('t.keys', k_acc, true);
    for r in select * from (values (pg_temp.fm('T/3920/1', td), 'declaration', ''), (pg_temp.fm('PI-3920-1', td), 'mismatch', 'names the proforma'), (pg_temp.fm('T/3920/9', td), 'not-theirs', ''), (pg_temp.fm('T/3920/1', td - 1), 'mismatch', 'invoice date'),
        (pg_temp.fm('T/3920/1', td, 'INR 1,000.00', 'INR 1,500.00'), 'mismatch', 'net amount'), (pg_temp.fm('T/3920/1', td, 'INR 20.00', 'INR 30.00'), 'mismatch', 'TDS amount'), (pg_temp.fm('T/3920/1', td, 'INR 1,180.00', 'INR 1,108.00'), 'mismatch', 'total amount'), (pg_temp.fm('T/3920/1', td, 'INR 1,160.00', 'INR 1,180.00'), 'mismatch', 'paid amount'),
        (pg_temp.fm('T/3920/1', td, 'TDS 2 %', 'TDS 10 %'), 'mismatch', 'TDS 10%'), (pg_temp.fm('T/3920/1', td, 'AAAPL1234C', 'BBBPL9999C'), 'mismatch', 'PAN'), (pg_temp.fm('T/3920/1', td, 'Name: Sample Tds Importer', 'Name: Bright Stone'), 'mismatch', 'company name'), (pg_temp.fm('T/3920/1', td, 'FEDREX TERMINALS', 'RKS GLOBAL LOGISTICS'), 'not-us', ''),
        (pg_temp.fm('T/3920/1', td, 'Date: 26/12/2026', 'Date:'), 'not-filled', 'date'), ('BILL OF LADING Shipper Sample Tds Importer Consignee to order Notify party same Vessel MSC ANNA Port of loading Mersin', 'bl', ''),
        ('FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor Sample Tds Importer Deductee FEDREX TERMINALS', 'certificate', ''), ('FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor Sample Tds Importer Deductee SOMEBODY ELSE', 'not-us', ''),
        ('FORM NO. 16A Certificate under section 203 of the Income-tax Act, 1961 for tax deducted at source. Deductor Sample Tds Importer Deductee FEDREX TERMINALS Period 01-Apr-2020 to 30-Jun-2020', 'mismatch', 'outside')) q(txt, want, says) loop
      n := n + 1; p := t || '/receipts/' || i1 || '/' || n || '.pdf'; v := public.cfs_tds_check(i1, p, r.txt, 'ocr', 'a.pdf', pg);
      if v->>'kind' <> r.want or coalesce(v->>'why', '') not ilike '%' || r.says || '%' or (v->>'ok')::boolean <> (r.want in ('declaration', 'certificate')) then raise exception 'FAIL: 3920 paper %: %', n, v; end if;
    end loop;
    v := public.cfs_tds_check(i1, t || '/receipts/' || i1 || '/s.pdf', pg_temp.fm('T/3920/1', td), 'ocr', 'a.pdf', '{"head":200,"sign":2,"stamp":0}'); if v->>'kind' <> 'not-signed' then raise exception 'FAIL: 3920 not signed: %', v; end if;
    perform pg_temp.no(format('select cfs_tds_check(%L, %L, ''x'', ''ocr'', ''a.pdf'', null, ''He sent it by mail'')', i1, t || '/receipts/' || i1 || '/z.pdf'), 'Only an Admin'); perform pg_temp.no(format('select cfs_tds_check(%L, ''x/z.pdf'', ''x'', ''ocr'', ''a.pdf'')', i1), 'was not read');
    -- a refused file is not kept; the right one is, and the next tax invoice goes
    perform pg_temp.no(format('update cfs_receipts set tds_letter_path = %L where id = %L', t || '/receipts/' || i1 || '/4.pdf', r1), 'was not passed');
    update public.cfs_receipts set tds_letter_path = t || '/receipts/' || i1 || '/1.pdf' where id = r1;
    if public.cfs_tds_hold(i2) <> '[]' or public.cfs_tds_pending() @> jsonb_build_array(jsonb_build_object('id', i1)) then raise exception 'FAIL: 3920 still waits'; end if;
    perform public.cfs_issue_invoice(i2, 'T/3920/2', td);
    -- an Admin lets one file through with a reason, and it is written down
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    v := public.cfs_tds_check(i1, t || '/receipts/' || i1 || '/adm.pdf', 'x', 'ocr', 'a.pdf', null, 'Seen the paper'); if v->>'kind' <> 'admin' or not exists (select 1 from public.tds_letter_checks where path like '%/adm.pdf' and ok and admin_reason = 'Seen the paper') then raise exception 'FAIL: 3920 the Admin: %', v; end if;
    -- the yard and another company have nothing
    perform set_config('t.uid', ops::text, true), set_config('t.admin', '', true), set_config('t.keys', k_ops, true);
    if public.cfs_tds_pending() <> '[]' or public.cfs_tds_format(i1) is not null then raise exception 'FAIL: 3920 the yard sees it'; end if; perform pg_temp.no(format('select cfs_tds_check(%L, ''x'', ''x'', ''ocr'', ''x'')', i1), 'Not allowed');
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true), set_config('t.tenant', (select id::text from public.tenants where company_kind = 'rks'), true);
    if public.cfs_tds_pending() <> '[]' or public.cfs_tds_hold(i2) <> '[]' then raise exception 'FAIL: 3920 another company sees it'; end if; perform pg_temp.no(format('select cfs_tds_check(%L, ''x'', ''x'', ''ocr'', ''x'')', i1), 'Not allowed'); perform set_config('t.tenant', '', true);
  end;
  -- 3922: other billing. An Admin writes and reads it; accounts with every tick, the yard and another company do not
  declare o uuid; o2 uuid; jc uuid; base jsonb; begin
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_name, mbl_no) values (t, 'MSWC', 'Sample Importer', 'OTHBL1') returning id into jc;
    base := jsonb_build_object('job_order_id', jc, 'spent_on', td, 'detail', ' Sample cost ', 'per', 'container', 'qty', 3, 'rate', 150.5);
    o := public.cfs_other_billing_save(base); if not exists (select 1 from public.cfs_other_billing where id = o and amount = 451.5 and detail = 'Sample cost' and created_by_name = 'Admin person') then raise exception 'FAIL: 3922 save'; end if;
    o2 := public.cfs_other_billing_save(base || '{"per": "job", "qty": 9, "rate": 700}'); if (select amount from public.cfs_other_billing where id = o2) <> 700 then raise exception 'FAIL: 3922 whole job order'; end if;
    perform public.cfs_other_billing_save(base || jsonb_build_object('id', o, 'qty', 2, 'paid_on', td)); if (select amount from public.cfs_other_billing where id = o) <> 301 then raise exception 'FAIL: 3922 edit'; end if;
    for r in select * from (values ('{"rate": 0}', 'above zero'), ('{"rate": -5}', 'above zero'), ('{"rate": 1.234}', 'two decimals'), ('{"rate": "NaN"}', 'above zero'), ('{"qty": 1.5}', 'whole number'), ('{"qty": 0}', 'whole number'), ('{"detail": " "}', 'what it is for'), ('{"spent_on": "2999-01-01"}', 'future'), ('{"paid_on": "2999-01-01"}', 'future'), ('{"spent_on": "0202-01-01"}', 'year'), ('{"spent_on": ""}', 'date'), ('{"per": "x"}', 'per container'), ('{"job_order_id": null}', 'not found')) q(ch, says) loop
      perform pg_temp.no(format('select cfs_other_billing_save(%L)', base || r.ch::jsonb), r.says); end loop;
    perform pg_temp.no(format('select cfs_other_billing_remove(%L, '' '')', o2), 'reason'); perform public.cfs_other_billing_remove(o2, 'Typed twice');
    perform pg_temp.no(format('select cfs_other_billing_remove(%L, ''again'')', o2), 'not there any more'); perform pg_temp.no(format('select cfs_other_billing_save(%L)', base || jsonb_build_object('id', o2)), 'not there any more');
    set local role authenticated; if (select count(*) from public.cfs_other_billing where job_order_id = jc) <> 2 then raise exception 'FAIL: 3922 an Admin reads it'; end if;
    perform pg_temp.no(format('update cfs_other_billing set rate = 1 where id = %L', o), 'permission denied'); reset role;
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true), set_config('t.keys', k_acc || ',cfs.margin.view', true);
    perform pg_temp.no(format('select cfs_other_billing_save(%L)', base), 'Not allowed'); perform pg_temp.no(format('select cfs_other_billing_remove(%L, ''because'')', o), 'Not allowed');
    set local role authenticated; if exists (select 1 from public.cfs_other_billing) then raise exception 'FAIL: 3922 accounts read it'; end if; reset role;
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true), set_config('t.tenant', (select id::text from public.tenants where company_kind = 'rks'), true);
    perform pg_temp.no(format('select cfs_other_billing_save(%L)', base), 'Not allowed'); set local role authenticated; if exists (select 1 from public.cfs_other_billing) then raise exception 'FAIL: 3922 another company reads it'; end if; reset role; perform set_config('t.tenant', '', true);
  end;
  -- 3923: Finance like RKS. Office expenses, no-dues certificates, the profit cards, the tax rate and Form 16A, each by its own tick; another company stays as it was
  declare c1 uuid; v1 uuid; jp uuid; jq uuid; ia uuid; ib uuid; d jsonb; b0 jsonb; m text := to_char(td, 'YYYY-MM'); fy text := public.no_dues_fy_of(td); rksid uuid := (select id from public.tenants where company_kind = 'rks'); q int := case extract(quarter from td)::int when 1 then 4 else extract(quarter from td)::int - 1 end; g0 numeric; begin
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true);
    b0 := public.cfs_profit_cards(date_trunc('month', td)::date, td);
    insert into public.cfs_customers (tenant_id, zoho_id, name) values (t, 'fin-c1', 'Finance Sample Importer') returning id into c1; insert into public.cfs_vendors (tenant_id, zoho_id, name) values (t, 'fin-v1', 'Finance Sample CFS') returning id into v1;
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no) values (t, 'MSWC', c1, 'Finance Sample Importer', 'FINBL1') returning id into jp;
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, customer_name, mbl_no) values (t, 'DRT', c1, 'Finance Sample Importer', 'FINBL2') returning id into jq;
    set local session_replication_role = replica; -- the papers of a finished job order, without going through every step again
    insert into public.cfs_invoices (id, tenant_id, partner_code, invoice_no, invoice_date, job_order_id, customer_id, customer_name, gst_mode, subtotal, cgst, sgst, igst, total, status) values
      (gen_random_uuid(), t, 'MSWC', 'FIN/1', td, jp, c1, 'Finance Sample Importer', 'intra', 1000, 90, 90, 0, 1180, 'issued') returning id into ia;
    insert into public.cfs_invoices (id, tenant_id, partner_code, invoice_no, invoice_date, job_order_id, customer_id, customer_name, gst_mode, subtotal, cgst, sgst, igst, total, status) values
      (gen_random_uuid(), t, 'DRT', 'FIN/2', td, jq, c1, 'Finance Sample Importer', 'intra', 5000, 450, 450, 0, 5900, 'issued') returning id into ib;
    insert into public.cfs_notes (tenant_id, kind, note_no, note_date, invoice_id, partner_code, amount, gst, reason, status) values (t, 'credit', 'FIN/C1', td, ia, 'MSWC', 50, 9, 'Sample', 'approved'), (t, 'credit', 'FIN/C2', td, ia, 'MSWC', 400, 72, 'Sample', 'pending');
    insert into public.cfs_bills (tenant_id, bill_no, bill_date, vendor_id, vendor_name, job_order_id, partner_code, subtotal, gst, total, status) values (t, 'FB1', td, v1, 'Finance Sample CFS', jp, 'MSWC', 600, 108, 708, 'approved'), (t, 'FB2', td, v1, 'Finance Sample CFS', jq, 'DRT', 100, 18, 118, 'entered');
    insert into public.cfs_receipts (tenant_id, invoice_id, received_on, mode, amount, tds_amount) values (t, ia, td, 'NEFT/RTGS', 1160, 20);
    set local session_replication_role = origin;
    perform public.cfs_other_billing_save(jsonb_build_object('job_order_id', jp, 'spent_on', td, 'detail', 'Sample cost', 'per', 'job', 'qty', 1, 'rate', 75));
    d := public.cfs_profit_cards(date_trunc('month', td)::date, td);
    if (select z->>'gross' || '/' || (z->>'sell') || '/' || (z->>'buy') || '/' || (z->>'freight') || '/' || (z->>'complete') from jsonb_array_elements(d->'bookings') z where z->>'id' = jp::text) is distinct from '275.00/950.00/600.00/75.00/true' then raise exception 'FAIL: 3923 the finished job order: %', d; end if;
    if (select z->>'missing' || (z->>'complete') || coalesce(z->>'gross', 'none') from jsonb_array_elements(d->'bookings') z where z->>'id' = jq::text) is distinct from '["a purchase bill waits for approval"]falsenone' then raise exception 'FAIL: 3923 the open job order: %', d; end if;
    if jsonb_array_length(d->'bookings') <> jsonb_array_length(b0->'bookings') + 2 or d->'loose' <> b0->'loose' or d->'expenses' <> '[]' or not d->'no_office' ? m or d->'tax' <> 'null' then raise exception 'FAIL: 3923 the rest: %', d; end if;
    perform pg_temp.no(format('select cfs_profit_cards(%L, %L)', td, td - 40), 'up to a year');
    -- office expenses: the cost before GST that is claimed back; and the tax rate
    perform public.office_bill_save(jsonb_build_object('name', 'Office rent', 'month', m || '-01', 'base', 100, 'gst_pct', 18, 'gst_claimable', true, 'bill_date', td));
    perform public.profit_tax_rate_set((d->>'fy')::int, 25.17); d := public.cfs_profit_cards(date_trunc('month', td)::date, td);
    if d->'expenses'->0->>'inr' is distinct from '100.00' or d->'no_office' ? m or d->'tax'->>'rate' <> '25.17' then raise exception 'FAIL: 3923 office and tax: %', d; end if;
    -- no-dues: the customer and the vendor of this year, one line each; marked asked, then back
    if (select string_agg(side || invoices || bills, ',' order by side) from public.no_dues_list(fy) where party_name like 'Finance Sample%') is distinct from 'Customer20,Vendor02' then raise exception 'FAIL: 3923 the no-dues list'; end if;
    perform public.no_dues_mark(fy, array['party:' || c1], 'asked', td); if (select status from public.no_dues_list(fy) where party_key = 'party:' || c1) <> 'Asked on mail' or (select count(*) from public.no_dues_list(fy) where party_key = 'party:' || c1) <> 1 then raise exception 'FAIL: 3923 asked'; end if;
    if not exists (select 1 from public.no_dues_years() where fy_code = fy and asked = 1) then raise exception 'FAIL: 3923 the years'; end if;
    -- Form 16A
    if (select tds_inr || '/' || quarter from public.cfs_form16a_list() where party_id = c1) is distinct from '20.00/' || q then raise exception 'FAIL: 3923 Form 16A list'; end if;
    perform pg_temp.no(format('select cfs_form16a_save(%L, %L, %s, '' '', %L, null, null)', c1, fy, q, td), 'certificate number'); perform pg_temp.no(format('select cfs_form16a_save(%L, %L, %s, ''A1'', %L, null, null)', c1, fy, q, td + 1), 'date');
    perform pg_temp.no(format('select cfs_form16a_save(%L, %L, %s, ''A1'', %L, ''x/y.pdf'', null)', c1, fy, q, td), 'not been uploaded'); perform pg_temp.no(format('select cfs_form16a_save(%L, %L, %s, ''A1'', %L, null, null)', c1, fy, q % 4 + 1, td), 'cut no TDS');
    perform public.cfs_form16a_save(c1, fy, q, 'A1', td, null, null); perform public.cfs_form16a_save(c1, fy, q, 'A2', td, null, null);
    if (select status || cert_no || saved_by_name from public.cfs_form16a_list() where party_id = c1) is distinct from 'ReceivedA2Admin person' then raise exception 'FAIL: 3923 Form 16A saved'; end if;
    -- accounts without the new ticks: no office expenses, no list, no profit; Form 16A by the invoice tick. With the see tick: sees, changes nothing
    perform set_config('t.uid', acc::text, true), set_config('t.admin', '', true), set_config('t.keys', k_acc || ',cfs.finance.view', true);
    perform pg_temp.no('select office_expenses()', 'do not have access'); if exists (select 1 from public.no_dues_list(fy)) or exists (select 1 from public.no_dues_years()) then raise exception 'FAIL: 3923 no-dues without the tick'; end if;
    perform pg_temp.no(format('select cfs_profit_cards(%L, %L)', td, td), 'not open to you'); perform pg_temp.no('select profit_tax_rate_set(2026, 1)', 'for Admins'); if not exists (select 1 from public.cfs_form16a_list()) then raise exception 'FAIL: 3923 accounts and Form 16A'; end if;
    set local role authenticated; perform pg_temp.no('select 1 from cfs_form16a', 'permission denied'); perform pg_temp.no('select _cfs_no_dues_src(null, null)', 'permission denied'); reset role;
    perform set_config('t.keys', k_acc || ',cfs.finance.view,cfs.office.view,cfs.nodues.view', true);
    if public.office_expenses()->>'can_use' <> 'false' or not exists (select 1 from public.no_dues_list(fy)) then raise exception 'FAIL: 3923 the see tick'; end if;
    perform pg_temp.no(format('select office_bill_save(%L)', jsonb_build_object('name', 'Phone', 'month', m || '-01', 'amount', 5)), 'do not have access'); perform pg_temp.no(format('select no_dues_mark(%L, %L, ''asked'')', fy, array['party:' || c1]), 'do');
    perform set_config('t.keys', k_acc || ',cfs.office.view,cfs.office.use,cfs.nodues.view,cfs.nodues.use', true); if not public.office_can_use() or not public.no_dues_can_use() then raise exception 'FAIL: 3923 the do tick'; end if;
    perform set_config('t.uid', ops::text, true), set_config('t.keys', k_ops, true); perform pg_temp.no('select * from cfs_form16a_list()', 'Not allowed'); perform pg_temp.no(format('select cfs_form16a_save(%L, %L, %s, ''A3'', %L, null, null)', c1, fy, q, td), 'Not allowed');
    -- another company: the Fedrex ticks open nothing there, its own do, and it sees nothing of Fedrex
    perform set_config('t.tenant', rksid::text, true), set_config('t.keys', 'cfs.office.view,cfs.office.use,cfs.nodues.view,cfs.nodues.use', true);
    if public.office_can_see() or public.office_can_use() or public.no_dues_can_see() or public.no_dues_can_use() then raise exception 'FAIL: 3923 a Fedrex tick works at another company'; end if;
    perform set_config('t.keys', 'fin.office.view,fin.no_dues.view,fin.no_dues.use', true); if not public.office_can_see() or public.office_can_use() or not public.no_dues_can_use() then raise exception 'FAIL: 3923 another company lost its own'; end if;
    perform set_config('t.uid', adm::text, true), set_config('t.admin', '1', true); if exists (select 1 from public.no_dues_list(fy)) or public.office_expenses()->'bills' <> '[]' then raise exception 'FAIL: 3923 another company sees Fedrex'; end if;
    perform pg_temp.no(format('select cfs_profit_cards(%L, %L)', td, td), 'not open to you'); perform set_config('t.tenant', '', true);
    -- the bell for a renewal goes to Fedrex's own page
    insert into public.office_expense_renewals (tenant_id, name, renew_by, created_at) values (t, 'Fire policy', td + 7, now() - interval '60 days'); perform public.office_renewal_reminders();
    if not exists (select 1 from public.notifications where type = 'renewal_due' and tenant_id = t and link = '/cfs/finance/office-expenses#renewals') then raise exception 'FAIL: 3923 the bell'; end if;
  end;
end $$;
-- 3925: no proforma and no tax invoice without the BL file on the job order, En-Block as well
set constraints all immediate; alter table public.cfs_invoices enable trigger cfs_invoices_needs_bl; -- waiting checks first, or the table cannot be altered
do $$ declare t uuid := public.auth_tenant_id(); td date := (now() at time zone 'Asia/Kolkata')::date; c uuid; j uuid; i uuid; f uuid; h jsonb; k text; ln jsonb := '[{"description":"Handling","charge_code":"handling","qty":1,"rate":1000}]';
begin
  perform set_config('t.admin', '1', true), set_config('t.tenant', '', true);
  insert into public.cfs_customers (tenant_id, zoho_id, name, gstin) values (t, 'Z3925', 'BL First Traders', '27AABCS1234F1Z5') returning id into c;
  foreach k in array array['Enbloc', 'DPD', 'Non-DPD'] loop
    insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, jo_type, source, doc_bl) values (t, 'MSWC', c, k, case k when 'Enbloc' then 'EDI' else 'BL' end, true) returning id into j;
    h := jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'PI-3925-' || k, 'customer_id', c, 'job_order_id', j, 'invoice_date', td);
    perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', h, ln), 'Upload the BL on job order');
    insert into public.cfs_jo_files (tenant_id, job_order_id, kind, file_name, storage_path) values (t, j, 'EDI', 'a.edi', 'x/a.edi'), (t, j, 'Bill of Entry', 'b.pdf', 'x/b.pdf');
    perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', h, ln), 'Upload the BL on job order');
    insert into public.cfs_jo_files (tenant_id, job_order_id, kind, file_name, storage_path) values (t, j, case k when 'DPD' then 'MBL' else 'BL' end, 'bl.pdf', 'x/bl.pdf') returning id into f;
    i := public.cfs_save_invoice(h, ln);
    perform pg_temp.no(format('delete from cfs_jo_files where id = %L', f), 'The BL stays'); perform pg_temp.no(format('update cfs_jo_files set kind = ''Other'' where id = %L', f), 'The BL stays');
    -- a job order that lost its BL some other way: no change, no approval, no tax invoice; a payment mark goes on
    alter table public.cfs_jo_files disable trigger cfs_jo_files_keep_bl; delete from public.cfs_jo_files where id = f; alter table public.cfs_jo_files enable trigger cfs_jo_files_keep_bl;
    perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', h || jsonb_build_object('id', i), replace(ln::text, '1000', '1200')), 'Upload the BL on job order');
    perform pg_temp.no(format('select set_config(''cfs.inv_issue'', ''1'', true); update cfs_invoices set status = ''issued'' where id = %L', i), 'Upload the BL on job order');
    perform pg_temp.no(format('select set_config(''cfs.inv_rpc'', ''1'', true); update cfs_invoices set approved_at = now() where id = %L', i), 'Upload the BL on job order');
    update public.cfs_invoices set needs_refresh = true where id = i;
    perform public.cfs_delete_invoice(i, 'test'); perform pg_temp.no(format('select cfs_restore_invoice(%L)', i), 'Upload the BL on job order');
  end loop;
  perform pg_temp.no(format('select cfs_save_invoice(%L, %L)', jsonb_build_object('partner_code', 'MSWC', 'proforma_no', 'PI-3925-0', 'customer_id', c, 'invoice_date', td), ln), 'Choose the job order first');
end $$;
-- 3926: storage paid till; a further storage paper takes only the days after it, and only once the one before is paid
do $$ declare t uuid := public.auth_tenant_id(); td date := (now() at time zone 'Asia/Kolkata')::date; c uuid; j uuid; b uuid; b2 uuid; a uuid; i2 uuid; i3 uuid; r record; h jsonb; ln jsonb := '[{"description":"Storage","charge_code":"storage_per_day","qty":2,"rate":100}]'; other jsonb := '[{"description":"Scan","charge_code":"scan","qty":1,"rate":100}]';
  pay text := 'select set_config(''cfs.inv_rpc'', ''1'', true); update cfs_invoices set paid_amount = %s where id = %L';
begin
  insert into public.cfs_customers (tenant_id, zoho_id, name, gstin) values (t, 'Z3926', 'Paid Till Traders', '27AABCP1234F1Z5') returning id into c;
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, jo_type, source, doc_bl) values (t, 'MSWC', c, 'DPD', 'BL', true) returning id into j;
  insert into public.cfs_jo_files (tenant_id, job_order_id, kind, file_name, storage_path) values (t, j, 'BL', 'bl.pdf', 'x/bl.pdf');
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, port_in_date, cfs_in_date, free_days) values (t, j, 'TEMU3926017', '20', td - 9, td - 9, 10) returning id into b; -- free days end today
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, port_in_date, cfs_in_date, free_days) values (t, j, 'TEMU3926022', '20', td - 9, td - 9, 10) returning id into b2;
  select * into r from public.cfs_storage_till(j) where container_id = b; if r.free_till <> td or r.paid_till <> td or r.open_till is not null then raise exception 'FAIL: 3926 the free days count as covered: %', r; end if;
  h := jsonb_build_object('partner_code', 'MSWC', 'customer_id', c, 'job_order_id', j, 'invoice_date', td);
  a := public.cfs_save_invoice(h || '{"proforma_no":"PI-3926-1"}', ln, jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'TEMU3926017', 'gate_in', td - 9, 'storage_from', td - 9, 'storage_to', td + 2, 'free_days', 10, 'paid_days', 2)));
  select * into r from public.cfs_storage_till(j) where container_id = b; if r.paid_till <> td or r.billed_till <> td + 2 or r.open_id <> a or r.open_no <> 'PI-3926-1' or r.open_till <> td + 2 then raise exception 'FAIL: 3926 unpaid: %', r; end if;
  perform set_config('cfs.inv_rpc', '1', true); update public.cfs_invoices set created_at = now() - interval '1 hour' where id = a; perform set_config('cfs.inv_rpc', '', true); -- all of this is one moment here: say which came first
  -- unpaid: no second storage paper; one without storage is fine, and so is another container
  perform pg_temp.no(format('select cfs_save_invoice(%L, %L, %L)', h || '{"proforma_no":"PI-3926-2"}', ln, jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'TEMU3926017', 'gate_in', td - 9, 'storage_from', td + 3, 'storage_to', td + 3, 'free_days', 10, 'paid_days', 1))), 'not paid in full yet');
  i3 := public.cfs_save_invoice(h || '{"proforma_no":"PI-3926-3"}', other, jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'TEMU3926017', 'gate_in', td - 9, 'storage_from', td + 3, 'storage_to', td + 2, 'free_days', 10, 'paid_days', 0), jsonb_build_object('container_id', b2, 'container_no', 'TEMU3926022', 'gate_in', td - 9, 'storage_from', td - 9, 'storage_to', td + 1, 'free_days', 10, 'paid_days', 1)));
  -- the unpaid one itself takes a new date
  perform public.cfs_save_invoice(h || jsonb_build_object('id', a, 'proforma_no', 'PI-3926-1'), ln, jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'TEMU3926017', 'gate_in', td - 9, 'storage_from', td - 9, 'storage_to', td + 2, 'free_days', 10, 'paid_days', 2)));
  -- part paid is not paid; paid moves the date by itself
  execute format(pay, '50', a); if (select paid_till from public.cfs_storage_till(j) where container_id = b) <> td then raise exception 'FAIL: 3926 part paid'; end if;
  execute format(pay, 'total', a); select * into r from public.cfs_storage_till(j) where container_id = b; if r.paid_till <> td + 2 or r.open_till is not null then raise exception 'FAIL: 3926 paid: %', r; end if;
  -- the same days twice are refused, the day after is taken
  perform pg_temp.no(format('select cfs_save_invoice(%L, %L, %L)', h || '{"proforma_no":"PI-3926-2"}', ln, jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'TEMU3926017', 'gate_in', td - 9, 'storage_from', td + 2, 'storage_to', td + 3, 'free_days', 10, 'paid_days', 2))), 'is already on');
  i2 := public.cfs_save_invoice(h || '{"proforma_no":"PI-3926-2"}', ln, jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'TEMU3926017', 'gate_in', td - 9, 'storage_from', td + 3, 'storage_to', td + 3, 'free_days', 10, 'paid_days', 1)));
  select * into r from public.cfs_storage_till(j) where container_id = b; if r.paid_till <> td + 2 or r.billed_till <> td + 3 or r.open_id <> i2 then raise exception 'FAIL: 3926 the second: %', r; end if;
  -- a payment taken back moves the date back
  execute format(pay, '0', a); if (select paid_till from public.cfs_storage_till(j) where container_id = b) <> td then raise exception 'FAIL: 3926 taken back'; end if; execute format(pay, 'total', a);
  -- a deleted draft gives its days back, and does not return once they are on another
  perform public.cfs_delete_invoice(i2, 'test'); perform public.cfs_save_invoice(h || '{"proforma_no":"PI-3926-4"}', ln, jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'TEMU3926017', 'gate_in', td - 9, 'storage_from', td + 3, 'storage_to', td + 4, 'free_days', 10, 'paid_days', 2)));
  perform pg_temp.no(format('select cfs_restore_invoice(%L)', i2), 'on another invoice by now');
  -- a yard person sees the dates, not the invoice; another company nothing; nobody without a tick
  perform set_config('t.admin', '', true), set_config('t.keys', 'cfs.incfs.view', true); select * into r from public.cfs_storage_till() where container_id = b; if r.paid_till <> td + 2 or r.open_id is not null or r.open_no is not null or r.open_till <> td + 4 then raise exception 'FAIL: 3926 the yard: %', r; end if;
  perform set_config('t.keys', '', true); perform pg_temp.no('select * from cfs_storage_till()', 'Not allowed'); perform set_config('t.admin', '1', true);
end $$;
-- 3927: the free days on a draft follow the container; when the paid days would change, or it is approved, the draft is marked instead
do $$ declare t uuid := public.auth_tenant_id(); td date := (now() at time zone 'Asia/Kolkata')::date; c uuid; j uuid; b uuid; a uuid; r record; ln jsonb := '[{"description":"Handling","charge_code":"handling","qty":1,"rate":1000}]';
begin
  perform set_config('t.admin', '1', true);
  insert into public.cfs_customers (tenant_id, zoho_id, name, gstin) values (t, 'Z3927', 'Free Days Traders', '27AABCF1234F1Z5') returning id into c;
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_id, jo_type, source, doc_bl) values (t, 'MSWC', c, 'DPD', 'BL', true) returning id into j;
  insert into public.cfs_jo_files (tenant_id, job_order_id, kind, file_name, storage_path) values (t, j, 'BL', 'bl.pdf', 'x/bl.pdf');
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, port_in_date, cfs_in_date, free_days) values (t, j, 'TEMU3927012', '20', td - 1, td - 1, 0) returning id into b;
  -- as on FPI/MSW26-27/0003: saved while the container had 0, no storage billed, then the container gets its 10 back
  a := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'customer_id', c, 'job_order_id', j, 'invoice_date', td, 'proforma_no', 'PI-3927-1'), ln, jsonb_build_array(jsonb_build_object('container_id', b, 'container_no', 'TEMU3927012', 'gate_in', td - 1, 'storage_from', td - 1, 'storage_to', td + 8, 'free_days', 0, 'paid_days', 0)));
  update public.cfs_containers set free_days = 10 where id = b;
  select x.free_days, x.paid_days, i.needs_refresh into r from public.cfs_invoice_containers x join public.cfs_invoices i on i.id = x.invoice_id where i.id = a; if r.free_days <> 10 or r.paid_days <> 0 or r.needs_refresh then raise exception 'FAIL: 3927 follows: %', r; end if;
  -- 5 free days would mean 5 paid days: the draft says so and keeps its figures
  update public.cfs_containers set free_days = 5 where id = b;
  select x.free_days, x.paid_days, i.needs_refresh into r from public.cfs_invoice_containers x join public.cfs_invoices i on i.id = x.invoice_id where i.id = a; if r.free_days <> 10 or not r.needs_refresh then raise exception 'FAIL: 3927 marked: %', r; end if;
  -- approved: nothing on it changes by itself
  update public.cfs_containers set free_days = 10 where id = b; perform set_config('cfs.inv_rpc', '1', true); update public.cfs_invoices set approved_at = now(), needs_refresh = false where id = a; perform set_config('cfs.inv_rpc', '', true);
  update public.cfs_containers set free_days = 14 where id = b;
  select x.free_days, i.needs_refresh, i.approved_at into r from public.cfs_invoice_containers x join public.cfs_invoices i on i.id = x.invoice_id where i.id = a; if r.free_days <> 10 or not r.needs_refresh or r.approved_at is null then raise exception 'FAIL: 3927 approved: %', r; end if;
  -- 3928: profit, other billing and the tax rate are for the people on the list; an Admin who is not on it gets none of them, and cannot put themselves on it
  delete from public.cfs_profit_viewers; if public.cfs_sees_profit() then raise exception 'FAIL: 3928 an Admin off the list sees profit'; end if;
  perform pg_temp.no(format('select cfs_profit_cards(%L, %L)', td, td), 'not open to you'); perform pg_temp.no('select profit_tax_rate_set(2026, 20)', 'Profit is for Admins');
  perform pg_temp.no('select cfs_other_billing_save(''{}'')', 'Not allowed'); perform pg_temp.no(format('select cfs_other_billing_remove(%L, ''because'')', j), 'Not allowed');
  set local role authenticated; if exists (select 1 from public.cfs_other_billing) then raise exception 'FAIL: 3928 other billing off the list'; end if;
  perform pg_temp.no('select 1 from cfs_profit_viewers', 'permission denied'); perform pg_temp.no('insert into cfs_profit_viewers (user_id) values (gen_random_uuid())', 'permission denied'); reset role;
end $$;
rollback;
