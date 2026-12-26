-- Made-up money of March 2031 at Kinetic, worked out by hand. Read inside a transaction that is rolled back (tests), or kept on a private copy (pictures).
-- Dollar rate 80. NVOCC, before GST:
--   export X1 (Nhava Sheva to Sohar, Prepaid, 2 x 20'): freight 200,000 + locals 50,000 (proforma) + agent's locals USD 30 = 2,400 + repair recovered 4,000 = 256,400
--     slot 2 x USD 500 = 80,000 + terminal 20,000 + port 3,000 + agent USD 60 = 4,800 + repair 6,000 = 113,800                                    profit 142,600
--   import M1 (Sohar to Nhava Sheva, ICD, Prepaid: the agent collects, 1 x 40'): freight USD 1,000 = 80,000 + locals 30,000 + detention 5,000 - credit 2,000 = 113,000
--     slot invoice 45,000 (the typed USD 600 does not count too) + haulage 12,000 + terminal 7,000 + commission USD 40 = 3,200 = 67,200            profit  45,800
--   empty moves: 3 boxes x USD 100 + 5,000 = 29,000                                                                       month 142,600 + 45,800 - 29,000 = 159,400
\set K '''346b813c-572d-487a-ba55-e800f04753fd'''
set local session_replication_role = replica;
insert into public.fx_rates (tenant_id, currency, rate_date, rate_inr) values (:K, 'USD', '2031-03-01', 80);
insert into public.agents (id, tenant_id, name, status) values ('00000000-0000-4000-8000-0000000003a1', :K, 'Test Sohar Agency', 'Active');
insert into public.bookings (id, tenant_id, booking_ref, module, direction, booking_party_name, pol, pod, final_place_of_discharge, booking_date, etd, eta, freight_terms, container_type, container_qty, origin_agent_id, pod_agent_id, workflow_status) values
  ('00000000-0000-4000-8000-0000000003b1', :K, 'TM-X1', 'nvocc', 'Export', 'Sample Traders', 'NHAVA SHEVA', 'SOHAR', 'SOHAR', '2031-03-01', '2031-03-10', '2031-03-16', 'Prepaid', '20GP', 2, null, '00000000-0000-4000-8000-0000000003a1', 'Booked'),
  ('00000000-0000-4000-8000-0000000003b2', :K, 'TM-M1', 'nvocc', 'Import', 'Sample Imports', 'SOHAR', 'NHAVA SHEVA', 'ICD TEST', '2031-03-02', '2031-03-12', '2031-03-18', 'Prepaid', '40HC', 1, '00000000-0000-4000-8000-0000000003a1', null, 'Booked');
insert into public.invoices (id, tenant_id, invoice_no, erp_ref, series, fy_code, type, doc_kind, status, booking_id, party_name, invoice_date, due_date, currency, subtotal, tax_total, total_inr, grand_total, made_in_erp, locked_at, bill_type) values
  ('00000000-0000-4000-8000-0000000003c1', :K, 'TM/F1', 'TM/F1', 'T', '3031', 'AR', 'Tax Invoice', 'Approved', '00000000-0000-4000-8000-0000000003b1', 'Sample Traders', '2031-03-10', '2031-03-17', 'INR', 200000, 0, 200000, 200000, true, now(), 'freight'),
  ('00000000-0000-4000-8000-0000000003c2', :K, 'TM/L1', 'TM/L1', 'T', '3031', 'AR', 'Proforma', 'Draft', '00000000-0000-4000-8000-0000000003b1', 'Sample Traders', '2031-03-10', '2031-03-17', 'INR', 50000, 9000, 59000, 59000, true, null, 'local'),
  ('00000000-0000-4000-8000-0000000003c3', :K, 'TM/L2', 'TM/L2', 'T', '3031', 'AR', 'Tax Invoice', 'Paid', '00000000-0000-4000-8000-0000000003b2', 'Sample Imports', '2031-03-18', '2031-03-25', 'INR', 30000, 5400, 35400, 35400, true, now(), 'local'),
  ('00000000-0000-4000-8000-0000000003c4', :K, 'TM/D1', 'TM/D1', 'T', '3031', 'AR', 'Debit Note', 'Approved', '00000000-0000-4000-8000-0000000003b2', 'Sample Imports', '2031-03-28', '2031-03-28', 'INR', 5000, 900, 5900, 5900, true, now(), null),
  ('00000000-0000-4000-8000-0000000003c5', :K, 'TM/C1', 'TM/C1', 'T', '3031', 'AR', 'Credit Note', 'Approved', '00000000-0000-4000-8000-0000000003b2', 'Sample Imports', '2031-03-28', null, 'INR', 2000, 360, 2360, 2360, true, now(), null),
  ('00000000-0000-4000-8000-0000000003c6', :K, 'TM/R1', 'TM/R1', 'T', '3031', 'AR', 'Debit Note', 'Approved', null, 'Sample Traders', '2031-03-29', '2031-03-29', 'INR', 4000, 720, 4720, 4720, true, now(), null);
insert into public.invoice_lines (invoice_id, tenant_id, line_no, particulars, qty, uom, rate, currency, inr_amount, taxable_amount) values
  ('00000000-0000-4000-8000-0000000003c1', :K, 1, 'OCEAN FREIGHT', 2, '20GP', 100000, 'INR', 200000, 200000), ('00000000-0000-4000-8000-0000000003c2', :K, 1, 'Terminal Handling Charges', 2, '20GP', 25000, 'INR', 50000, 50000),
  ('00000000-0000-4000-8000-0000000003c3', :K, 1, 'Terminal Handling Charges', 1, '40HC', 30000, 'INR', 30000, 30000), ('00000000-0000-4000-8000-0000000003c4', :K, 1, 'Detention charges', 1, 'DAYS', 5000, 'INR', 5000, 5000),
  ('00000000-0000-4000-8000-0000000003c5', :K, 1, 'Detention waiver', 1, 'BL', 2000, 'INR', 2000, 2000), ('00000000-0000-4000-8000-0000000003c6', :K, 1, 'CONTAINER DAMAGE CHARGES', 1, 'BL', 4000, 'INR', 4000, 4000);
insert into public.booking_charges (id, tenant_id, booking_id, charge_name, type, amount, currency) values
  ('00000000-0000-4000-8000-0000000003d1', :K, '00000000-0000-4000-8000-0000000003b1', 'Slot cost', 'buy', 1000, 'USD'), ('00000000-0000-4000-8000-0000000003d2', :K, '00000000-0000-4000-8000-0000000003b2', 'Inland haulage', 'buy', 12000, 'INR'),
  ('00000000-0000-4000-8000-0000000003d3', :K, '00000000-0000-4000-8000-0000000003b2', 'Terminal handling', 'buy', 7000, 'INR'), ('00000000-0000-4000-8000-0000000003d4', :K, '00000000-0000-4000-8000-0000000003b1', 'Ocean freight', 'sell', 2500, 'USD');
insert into public.kl_booking_slot_costs (id, tenant_id, booking_id, box_type, boxes, rate, currency, charge_id) values
  ('00000000-0000-4000-8000-0000000003e1', :K, '00000000-0000-4000-8000-0000000003b1', '20GP', 2, 500, 'USD', '00000000-0000-4000-8000-0000000003d1'), ('00000000-0000-4000-8000-0000000003e2', :K, '00000000-0000-4000-8000-0000000003b2', '40HC', 1, 600, 'USD', null);
insert into public.sales_purchase_docs (id, tenant_id, booking_id, path, file_name, vendor, vendor_invoice_no, confirmed_at, kind, inv_date, inv_currency, inv_taxable, inv_gst, inv_total, uploaded_by, uploaded_by_name) values
  ('00000000-0000-4000-8000-0000000003f1', :K, '00000000-0000-4000-8000-0000000003b1', 't/tm-1', 'terminal.pdf', 'Sample Terminal', 'ST/1', now(), 'local', '2031-03-09', 'INR', 20000, 3600, 23600, 'be7d3715-3883-4584-82d2-323e96d64cc8', 'Test'),
  ('00000000-0000-4000-8000-0000000003f2', :K, '00000000-0000-4000-8000-0000000003b2', 't/tm-2', 'slot.pdf', 'Sample Feeder', 'SF/1', now(), 'freight', '2031-03-12', 'INR', 45000, 2250, 47250, 'be7d3715-3883-4584-82d2-323e96d64cc8', 'Test'),
  ('00000000-0000-4000-8000-0000000003f3', :K, null, 't/tm-3', 'port.pdf', 'Sample Surveyor', 'SS/1', now(), 'other', '2031-03-15', 'INR', 3000, 540, 3540, 'be7d3715-3883-4584-82d2-323e96d64cc8', 'Test');
insert into public.kl_port_invoices (id, tenant_id, vendor, invoice_no, inv_date, currency, taxable, gst, total, our_taxable, our_gst, our_total, split_method, doc_id) values
  ('00000000-0000-4000-8000-000000000391', :K, 'Sample Surveyor', 'SS/1', '2031-03-15', 'INR', 9000, 1620, 10620, 3000, 540, 3540, 'container', '00000000-0000-4000-8000-0000000003f3');
insert into public.kl_port_invoice_lines (tenant_id, port_invoice_id, sort, container_no, amount, booking_id) values (:K, '00000000-0000-4000-8000-000000000391', 1, 'TESU1111111', 3000, '00000000-0000-4000-8000-0000000003b1'), (:K, '00000000-0000-4000-8000-000000000391', 2, 'TESU2222222', 6000, null);
insert into public.kl_settlements (id, tenant_id, agent_id, month, ref, currency, status) values ('00000000-0000-4000-8000-000000000371', :K, '00000000-0000-4000-8000-0000000003a1', '2031-03-01', 'TM-SOA', 'USD', 'sent');
insert into public.kl_settlement_lines (id, tenant_id, settlement_id, booking_id, kind, side, what, agent_collected, kinetic_due, agent_due) values
  ('00000000-0000-4000-8000-000000000381', :K, '00000000-0000-4000-8000-000000000371', '00000000-0000-4000-8000-0000000003b1', 'local_charge', 'Export', 'Delivery order fee', 100, 30, null),
  ('00000000-0000-4000-8000-000000000382', :K, '00000000-0000-4000-8000-000000000371', '00000000-0000-4000-8000-0000000003b1', 'commission', 'Export', 'Commission', null, null, 50),
  ('00000000-0000-4000-8000-000000000383', :K, '00000000-0000-4000-8000-000000000371', '00000000-0000-4000-8000-0000000003b1', 'handling', 'Export', 'Handling', null, null, 10),
  ('00000000-0000-4000-8000-000000000384', :K, '00000000-0000-4000-8000-000000000371', '00000000-0000-4000-8000-0000000003b2', 'freight_collect', 'Import', 'Freight collected by the agent', 1000, 1000, null),
  ('00000000-0000-4000-8000-000000000385', :K, '00000000-0000-4000-8000-000000000371', '00000000-0000-4000-8000-0000000003b2', 'commission', 'Import', 'Commission', null, null, 40);
insert into public.approvals (id, tenant_id, entity_type, entity_id, summary, requested_by, status, decided_at) values ('00000000-0000-4000-8000-000000000361', :K, 'repair_estimate', '00000000-0000-4000-8000-000000000362', 'Sample repair', 'Test', 'Approved', '2031-03-27');
insert into public.mnr_estimates (id, tenant_id, job_no, container_id, returned_on_booking_id, estimate_ref, damage, charge_to, stage, approval_id, recovery_invoice_id)
  select '00000000-0000-4000-8000-000000000362', :K, 'TMR-1', c.id, '00000000-0000-4000-8000-0000000003b1', 'EST-1', 'Dent', 'customer', 'in_repair', '00000000-0000-4000-8000-000000000361', '00000000-0000-4000-8000-0000000003c6' from public.containers c order by c.id limit 1;
insert into public.mnr_estimate_lines (id, estimate_id, line_no, repair) select '00000000-0000-4000-8000-000000000363', '00000000-0000-4000-8000-000000000362', 1, 'Panel' ;
insert into public.mnr_estimate_line_costs (line_id, tenant_id, amount, currency) values ('00000000-0000-4000-8000-000000000363', :K, 6000, 'INR');
insert into public.kl_empty_moves (id, tenant_id, from_port, to_port, size_group, carrier, status, sailed_at, slot_cost_per_box, slot_currency, local_cost_inr) values ('00000000-0000-4000-8000-000000000351', :K, 'NHAVA SHEVA', 'JEBEL ALI', '20', 'Sample Feeder', 'sailed', '2031-03-20', 100, 'USD', 5000);
insert into public.kl_empty_move_boxes (move_id, container_id, tenant_id) select '00000000-0000-4000-8000-000000000351', c.id, :K from public.containers c order by c.id limit 3;
set local session_replication_role = origin;

-- Freight, the RKS rule: Collect F1: sales 300,000 - line freight 180,000 - line locals 40,000 = 80,000.  Prepaid F2: 2 x USD (1,200 - 1,000) = 32,000 + locals 60,000 - line locals 25,000 = 67,000
set local session_replication_role = replica;
insert into public.ff_shipments (id, tenant_id, ref, mode, booking_type, customer_name, line_name, port_of_loading, destination, agent_name, number_of_containers, container_type, mbl_freight_terms, pol_etd, pod_eta, created_at, workflow_status) values
  ('00000000-0000-4000-8000-0000000004b1', :K, 'TM-F1', 'Sea FCL', 'Import', 'Sample Traders', 'Sample Line', 'JEBEL ALI', 'NHAVA SHEVA', 'Test Dubai Agency', '1', '40HC', 'Collect', '2031-03-02', '2031-03-08', '2031-03-01', 'Open'),
  ('00000000-0000-4000-8000-0000000004b2', :K, 'TM-F2', 'Sea FCL', 'Import', 'Sample Imports', 'Sample Line', 'JEBEL ALI', 'NHAVA SHEVA', 'Test Dubai Agency', '2', '20GP', 'Prepaid', '2031-03-03', '2031-03-09', '2031-03-01', 'Open');
insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, buy_rate, sell_rate, currency, saved_qty) values (:K, '00000000-0000-4000-8000-0000000004b2', '20GP', 1000, 1200, 'USD', 2), (:K, '00000000-0000-4000-8000-0000000004b1', '40HC', 1900, 2500, 'USD', 1);
insert into public.invoices (id, tenant_id, invoice_no, erp_ref, series, fy_code, type, doc_kind, status, ff_shipment_id, party_name, invoice_date, due_date, currency, subtotal, tax_total, total_inr, grand_total, made_in_erp, locked_at) values
  ('00000000-0000-4000-8000-0000000004c1', :K, 'TM/FF1', 'TM/FF1', 'T', '3031', 'AR', 'Tax Invoice', 'Approved', '00000000-0000-4000-8000-0000000004b1', 'Sample Traders', '2031-03-08', '2031-03-15', 'INR', 300000, 15000, 315000, 315000, true, now()),
  ('00000000-0000-4000-8000-0000000004c2', :K, 'TM/FF2', 'TM/FF2', 'T', '3031', 'AR', 'Tax Invoice', 'Approved', '00000000-0000-4000-8000-0000000004b2', 'Sample Imports', '2031-03-09', '2031-03-16', 'INR', 60000, 10800, 70800, 70800, true, now());
insert into public.invoice_lines (invoice_id, tenant_id, line_no, particulars, qty, uom, rate, currency, inr_amount, taxable_amount) values
  ('00000000-0000-4000-8000-0000000004c1', :K, 1, 'OCEAN FREIGHT', 1, '40HC', 200000, 'INR', 200000, 200000), ('00000000-0000-4000-8000-0000000004c1', :K, 2, 'IMPORT LOCAL CHARGES', 1, '40HC', 100000, 'INR', 100000, 100000),
  ('00000000-0000-4000-8000-0000000004c2', :K, 1, 'IMPORT LOCAL CHARGES', 2, '20GP', 30000, 'INR', 60000, 60000);
insert into public.sales_purchase_docs (id, tenant_id, ff_shipment_id, path, file_name, vendor, vendor_invoice_no, confirmed_at, kind, inv_date, inv_currency, inv_taxable, inv_gst, inv_total, uploaded_by, uploaded_by_name) values
  ('00000000-0000-4000-8000-0000000004f1', :K, '00000000-0000-4000-8000-0000000004b1', 't/tm-4', 'a.pdf', 'Sample Line', 'SL/1', now(), 'freight', '2031-03-08', 'INR', 180000, 9000, 189000, 'be7d3715-3883-4584-82d2-323e96d64cc8', 'Test'),
  ('00000000-0000-4000-8000-0000000004f2', :K, '00000000-0000-4000-8000-0000000004b1', 't/tm-5', 'b.pdf', 'Sample Line', 'SL/2', now(), 'local', '2031-03-08', 'INR', 40000, 7200, 47200, 'be7d3715-3883-4584-82d2-323e96d64cc8', 'Test'),
  ('00000000-0000-4000-8000-0000000004f3', :K, '00000000-0000-4000-8000-0000000004b2', 't/tm-6', 'c.pdf', 'Sample Line', 'SL/3', now(), 'local', '2031-03-09', 'INR', 25000, 4500, 29500, 'be7d3715-3883-4584-82d2-323e96d64cc8', 'Test');
set local session_replication_role = origin;
