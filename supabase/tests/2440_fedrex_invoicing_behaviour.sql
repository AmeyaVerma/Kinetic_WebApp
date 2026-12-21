-- 2440 behaviour test. Runs on a LOCAL copy (stubs for auth: t.uid, t.tenant, t.admin settings), never on live. Everything rolls back.
-- Each check raises when the rule does not hold; the last line prints ALL 2440 CHECKS PASSED.
begin;
do $$
declare t uuid := (select id from public.tenants where name ilike 'fedrex%' limit 1);
  ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid(); cu uuid; cu2 uuid; inv uuid; inv2 uuid; r public.cfs_invoices; n int; v text; vd uuid; bl uuid; b public.cfs_bills; nt uuid; ch uuid; ok boolean;
begin
  insert into public.profiles (id, name) values (ua, 'Ops person'), (ub, 'Admin person');
  perform set_config('t.tenant', t::text, true);
  perform set_config('t.uid', ua::text, true); perform set_config('t.admin', '', true);

  -- master added by someone who is not Admin: usable at once, marked for review
  insert into public.cfs_customers (tenant_id, zoho_id, name, gstin, state, payment_terms) values (t, 'ERP-T1', 'Test Clearing Pvt Ltd', '27ABCDE1234F1Z5', 'Maharashtra', 15) returning id into cu;
  if (select review_status from public.cfs_customers where id = cu) <> 'review' then raise exception 'FAIL: non-admin add should be marked review'; end if;
  begin update public.cfs_customers set review_status = 'ok' where id = cu; raise exception 'FAIL: review mark edited by hand'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  update public.cfs_customers set phone = '9999' where id = cu;   -- ordinary edit allowed
  if (select updated_at from public.cfs_customers where id = cu) is null then raise exception 'FAIL: updated_at not set on edit'; end if;

  -- invoice: GST per line from the charge master, round-off, due date from credit days
  update public.cfs_charges set gst_rate = 18 where tenant_id = t;
  perform set_config('t.admin', '1', true);
  update public.cfs_charges set gst_rate = 5 where tenant_id = t and code = 'scan';      -- Admin may change a GST rate
  perform set_config('t.admin', '', true);
  begin update public.cfs_charges set gst_rate = 12 where tenant_id = t and code = 'scan'; raise exception 'FAIL: non-admin changed GST rate'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  inv := public.cfs_save_invoice(jsonb_build_object('partner_code', 'MSWC', 'invoice_no', 'T/0001', 'invoice_date', '2026-12-21', 'customer_id', cu, 'gst_mode', 'intra', 'proforma_no', 'FPI/T/1'),
    jsonb_build_array(jsonb_build_object('description', 'Handling', 'charge_code', 'handling', 'qty', 2, 'rate', 1000.33), jsonb_build_object('description', 'Scan', 'charge_code', 'scan', 'qty', 1, 'rate', 3500)));
  select * into r from public.cfs_invoices where id = inv;
  -- 2000.66 @18% = 180.06+180.06 ; 3500 @5% = 87.50+87.50 ; raw 6035.78 -> total 6036, round-off 0.22
  if r.subtotal <> 5500.66 or r.cgst <> 267.56 or r.sgst <> 267.56 or r.total <> 6036 or r.round_off <> 0.22 then raise exception 'FAIL: totals % % % % %', r.subtotal, r.cgst, r.sgst, r.total, r.round_off; end if;
  if r.due_date <> date '2027-01-05' then raise exception 'FAIL: due date %', r.due_date; end if;
  if r.proforma_no <> 'FPI/T/1' then raise exception 'FAIL: proforma no'; end if;
  if (select gst_rate from public.cfs_invoice_lines where invoice_id = inv and charge_code = 'scan') <> 5 then raise exception 'FAIL: line gst rate'; end if;
  if (select sum(cgst + sgst + igst) from public.cfs_invoice_lines where invoice_id = inv) <> r.cgst + r.sgst + r.igst then raise exception 'FAIL: line tax does not add up'; end if;
  -- IGST invoice
  inv2 := public.cfs_save_invoice(jsonb_build_object('partner_code', 'DRT', 'invoice_no', 'T/0002', 'customer_id', cu, 'gst_mode', 'inter'), jsonb_build_array(jsonb_build_object('description', 'Handling', 'charge_code', 'handling', 'qty', 1, 'rate', 100)));
  if (select igst from public.cfs_invoices where id = inv2) <> 18 or (select total from public.cfs_invoices where id = inv2) <> 118 then raise exception 'FAIL: IGST'; end if;

  -- delete draft: Admin only, reason needed, number freed, restore
  begin perform public.cfs_delete_invoice(inv2, 'test'); raise exception 'FAIL: non-admin deleted a draft'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform set_config('t.admin', '1', true);
  begin perform public.cfs_delete_invoice(inv2, ' '); raise exception 'FAIL: delete without reason'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform public.cfs_delete_invoice(inv2, 'Typed twice');
  if (select deleted_at from public.cfs_invoices where id = inv2) is null then raise exception 'FAIL: not deleted'; end if;
  perform public.cfs_restore_invoice(inv2);
  if (select invoice_no from public.cfs_invoices where id = inv2) <> 'T/0002' then raise exception 'FAIL: restore number'; end if;
  perform set_config('t.admin', '', true);

  -- issue (Proforma -> Tax invoice), then frozen; cannot delete an issued one
  perform public.cfs_issue_invoice(inv);
  if (select status from public.cfs_invoices where id = inv) <> 'issued' then raise exception 'FAIL: issue'; end if;
  begin update public.cfs_invoices set round_off = 0 where id = inv; raise exception 'FAIL: issued round-off changed'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform set_config('t.admin', '1', true);
  begin perform public.cfs_delete_invoice(inv, 'x'); raise exception 'FAIL: issued deleted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform set_config('t.admin', '', true);

  -- credit note with lines, capped at the invoice total; only pending notes change
  nt := public.cfs_save_note(jsonb_build_object('kind', 'credit', 'note_no', 'CN/T/1', 'invoice_id', inv, 'reason', 'Rate difference', 'reason_code', 'rate'),
    jsonb_build_array(jsonb_build_object('description', 'Handling rate difference', 'charge_code', 'handling', 'qty', 1, 'rate', 1000)));
  if (select total from public.cfs_notes where id = nt) <> 1180 or (select party_name from public.cfs_notes where id = nt) is null then raise exception 'FAIL: note totals or party'; end if;
  if (select count(*) from public.cfs_note_lines where note_id = nt) <> 1 then raise exception 'FAIL: note lines'; end if;
  begin perform public.cfs_save_note(jsonb_build_object('kind', 'credit', 'note_no', 'CN/T/2', 'invoice_id', inv, 'reason', 'too big'), jsonb_build_array(jsonb_build_object('description', 'x', 'charge_code', 'handling', 'qty', 1, 'rate', 5000)));
    raise exception 'FAIL: credit over the invoice total'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin insert into public.cfs_note_lines (tenant_id, note_id, sr, description) values (t, nt, 9, 'sneak'); raise exception 'FAIL: note line written directly'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform public.cfs_save_note(jsonb_build_object('kind', 'credit', 'note_no', 'CN/T/3', 'invoice_id', inv2, 'reason', 'draft'), jsonb_build_array(jsonb_build_object('description', 'x', 'qty', 1, 'rate', 1)));
    raise exception 'FAIL: note on a draft'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;

  -- purchase bill: TDS from the vendor, approval before payment, not your own, no overpayment, paid amount follows payments
  insert into public.cfs_vendors (tenant_id, zoho_id, name, tds_pct, tds_section) values (t, 'ERP-V1', 'Test Transporter', 2, '194C') returning id into vd;
  bl := public.cfs_save_bill(jsonb_build_object('bill_no', 'TR/1', 'vendor_id', vd, 'gst_mode', 'intra'), jsonb_build_array(jsonb_build_object('description', 'Transport', 'qty', 1, 'rate', 10000, 'gst_rate', 18)));
  select * into b from public.cfs_bills where id = bl;
  if b.status <> 'entered' or b.tds_amount <> 200 or b.net_payable <> 11600 or b.tds_section <> '194C' then raise exception 'FAIL: bill tds % % %', b.status, b.tds_amount, b.net_payable; end if;
  update public.cfs_bills set created_by = ua where id = bl;
  begin insert into public.cfs_bill_payments (tenant_id, bill_id, paid_on, amount) values (t, bl, current_date, 100); raise exception 'FAIL: paid before approval'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  begin perform public.cfs_decide_bill(bl, 'approve'); raise exception 'FAIL: own bill approved'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  perform set_config('t.uid', ub::text, true);
  perform public.cfs_decide_bill(bl, 'approve');
  begin perform public.cfs_save_bill(jsonb_build_object('id', bl, 'bill_no', 'TR/1', 'vendor_id', vd), jsonb_build_array(jsonb_build_object('description', 'x', 'qty', 1, 'rate', 1))); raise exception 'FAIL: approved bill edited'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  insert into public.cfs_bill_payments (tenant_id, bill_id, paid_on, amount, reference) values (t, bl, current_date, 6000, 'UTR1');
  begin insert into public.cfs_bill_payments (tenant_id, bill_id, paid_on, amount) values (t, bl, current_date, 6000); raise exception 'FAIL: overpaid'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;
  if (select paid_amount from public.cfs_bills where id = bl) <> 6000 then raise exception 'FAIL: paid sync'; end if;
  update public.cfs_bill_payments set voided_at = now(), void_reason = 'wrong UTR' where bill_id = bl;
  if (select paid_amount from public.cfs_bills where id = bl) <> 0 then raise exception 'FAIL: void sync'; end if;

  -- remove: unused deleted, used deactivated; review approve; merge moves the invoices
  perform set_config('t.admin', '1', true);
  insert into public.cfs_customers (tenant_id, zoho_id, name) values (t, 'ERP-T2', 'Test Clearing Private Limited') returning id into cu2;
  if (select review_status from public.cfs_customers where id = cu2) <> 'ok' then raise exception 'FAIL: admin add should be ok'; end if;
  v := public.cfs_master_review('cfs_customers', cu, 'approve');
  if v <> 'approved' or (select review_status from public.cfs_customers where id = cu) <> 'ok' then raise exception 'FAIL: approve'; end if;
  perform public.cfs_master_merge('cfs_customers', cu2, cu);
  if (select count(*) from public.cfs_invoices where customer_id = cu2) <> 2 or (select status from public.cfs_customers where id = cu) <> 'Inactive' then raise exception 'FAIL: merge'; end if;
  if (select customer_name from public.cfs_invoices where id = inv) <> 'Test Clearing Pvt Ltd' then raise exception 'FAIL: issued invoice name changed by merge'; end if;
  v := public.cfs_master_remove('cfs_customers', cu2, 'dup');
  if v <> 'deactivated' then raise exception 'FAIL: used customer should deactivate'; end if;
  insert into public.cfs_lines (tenant_id, name) values (t, 'Never used line') returning id into ch;
  v := public.cfs_master_remove('cfs_lines', ch, 'typo');
  if v <> 'deleted' or exists (select 1 from public.cfs_lines where id = ch) then raise exception 'FAIL: unused line should delete'; end if;
  perform set_config('t.admin', '', true);
  begin perform public.cfs_master_remove('cfs_vendors', vd, 'x'); raise exception 'FAIL: non-admin removed'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; end;

  raise notice 'ALL 2440 CHECKS PASSED';
end $$;
rollback;
