-- Proof for 2650, on the newest draft RKS proforma that has all its papers. Everything is rolled back: it ends in an error on purpose,
-- "2650 PROOF OK", with the list of what was checked. Any other error is a failure. Run after 2650 inside the same rolled-back run, or later.
do $proof$
declare
  rks constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';
  seema constant uuid := '75e73303-a118-4169-a636-e74549d5e03e'; sidd constant uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
  rohit constant uuid := '2aee237f-6dc4-4a4a-8fc6-4d77839cd579'; acc constant uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  v uuid; a uuid; b uuid; cn uuid; j jsonb; n int; c0 int; c1 int; done text[] := '{}'; i public.invoices%rowtype; p jsonb;
begin
  select x.id into v from public.invoices x
   where x.tenant_id = rks and x.type = 'AR' and x.doc_kind = 'Proforma' and x.made_in_erp and x.locked_at is null and x.deleted_at is null and x.ff_shipment_id is not null
     and coalesce(x.status, '') <> 'Cancelled' and exists (select 1 from public.invoice_lines l where l.invoice_id = x.id)
     and jsonb_array_length(coalesce(public._ff_docs_missing(x.ff_shipment_id, x.party_id) -> 'missing', '[]')) = 0
   order by x.created_at desc limit 1;
  if v is null then raise exception 'FAIL: no draft proforma to try on'; end if;
  -- as if an Admin had allowed the Tax Invoice without the payment, so the proof is about the approvals only
  update public.profiles set active_tenant_id = rks where id in (seema, sidd, rohit, acc);
  perform set_config('request.jwt.claims', json_build_object('sub', sidd, 'role', 'authenticated')::text, true);
  perform public.rks_tax_override(v, 'Proof of 2650, rolled back');

  perform set_config('request.jwt.claims', json_build_object('sub', acc, 'role', 'authenticated')::text, true);
  begin perform public.create_tax_invoice(v); raise exception 'FAIL: created with no approval';
  exception when others then if sqlerrm !~ 'not approved yet' then raise exception 'FAIL 1: %', sqlerrm; end if; end;
  done := done || '1 no Tax Invoice without approval'::text;

  select last_value into c0 from public.document_sequences where tenant_id = rks and series = 'rks_inv' and fy_code = public.fy_code();
  a := public.rks_invoice_approval_send(v, 'Tax Invoice', 'Please check');
  select last_value into c1 from public.document_sequences where tenant_id = rks and series = 'rks_inv' and fy_code = public.fy_code();
  select * into i from public.invoices where id = v;
  if c0 is distinct from c1 or i.locked_at is not null or i.doc_kind <> 'Proforma' then raise exception 'FAIL 2: sending changed the invoice or used a number'; end if;
  if not exists (select 1 from public.notifications where user_id = seema and type = 'invoice_approval' and link like '%' || a) then raise exception 'FAIL 2: Seema not told'; end if;
  if exists (select 1 from public.notifications where user_id in (sidd, rohit) and link like '%' || a) then raise exception 'FAIL 2: told too early'; end if;
  done := done || '2 sending uses no number, only Seema is told'::text;

  begin perform public.rks_invoice_approval_send(v, 'Tax Invoice'); raise exception 'FAIL: sent twice';
  exception when others then if sqlerrm !~ 'Already sent' then raise exception 'FAIL 3: %', sqlerrm; end if; end;
  foreach b in array array[acc, sidd, rohit] loop
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    begin perform public.rks_invoice_approval_decide(a, true); raise exception 'FAIL: decided out of turn';
    exception when others then if sqlerrm !~ 'waiting for Seema' then raise exception 'FAIL 3: %', sqlerrm; end if; end;
  end loop;
  done := done || '3 nobody can decide out of turn'::text;

  perform set_config('request.jwt.claims', json_build_object('sub', seema, 'role', 'authenticated')::text, true);
  if public.rks_invoice_approval_count() <> (select count(*) from public.rks_invoice_approvals where status = 'Waiting' and step = 1 and tenant_id = rks) then raise exception 'FAIL 4: count'; end if;
  j := public.rks_invoice_approval_decide(a, true, 'Figures fine');
  if exists (select 1 from public.notifications where user_id = seema and type = 'invoice_approval' and link like '%' || a and read_at is null) then raise exception 'FAIL 4: her notice stays'; end if;
  if j ->> 'result' <> 'next' or not exists (select 1 from public.notifications where user_id = sidd and link like '%' || a) then raise exception 'FAIL 4: %', j; end if;
  begin perform public.create_tax_invoice(v); raise exception 'FAIL: created after one approval';
  exception when others then if sqlerrm !~ 'not approved yet' then raise exception 'FAIL 4: %', sqlerrm; end if; end;
  done := done || '4 Seema approves, it moves to Siddharth, still not final (an Admin cannot force it)'::text;

  -- an edit after an approval
  perform set_config('request.jwt.claims', json_build_object('sub', acc, 'role', 'authenticated')::text, true);
  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoice_lines set rate = rate + 1, amount = amount + 1, taxable_amount = taxable_amount + 1 where id = (select id from public.invoice_lines where invoice_id = v order by line_no limit 1);
  perform set_config('request.jwt.claims', json_build_object('sub', sidd, 'role', 'authenticated')::text, true);
  j := public.rks_invoice_approval_decide(a, true);
  if j ->> 'result' <> 'closed' or (select status from public.rks_invoice_approvals where id = a) <> 'Changed' then raise exception 'FAIL 5: %', j; end if;
  update public.invoice_lines set rate = rate - 1, amount = amount - 1, taxable_amount = taxable_amount - 1 where id = (select id from public.invoice_lines where invoice_id = v order by line_no limit 1);
  perform set_config('app.erp_invoice_fn', '', true);
  done := done || '5 a change after sending cancels the approval'::text;

  -- reject goes back to the person who sent it, with the comment, and starts again from Seema
  perform set_config('request.jwt.claims', json_build_object('sub', acc, 'role', 'authenticated')::text, true);
  a := public.rks_invoice_approval_send(v, 'Tax Invoice');
  if (select step from public.rks_invoice_approvals where id = a) <> 1 then raise exception 'FAIL 6: step'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', seema, 'role', 'authenticated')::text, true); perform public.rks_invoice_approval_decide(a, true);
  perform set_config('request.jwt.claims', json_build_object('sub', sidd, 'role', 'authenticated')::text, true);
  j := public.rks_invoice_approval_decide(a, false, 'Wrong rate');
  if j ->> 'result' <> 'rejected' or not exists (select 1 from public.notifications where user_id = acc and type = 'request_decided' and title like '%rejected by Siddharth%' and body like 'Wrong rate%' and link like '%' || a) then
    raise exception 'FAIL 6: % %', j, (select string_agg(title || '|' || body, ';') from public.notifications where user_id = acc and link like '%' || a); end if;
  perform set_config('request.jwt.claims', json_build_object('sub', rohit, 'role', 'authenticated')::text, true);
  if (public.rks_invoice_approval_decide(a, true) ->> 'result') <> 'closed' then raise exception 'FAIL 6: a rejected one was decided'; end if;
  done := done || '6 a rejection goes back to Accounts with the comment and stops there'::text;

  -- the other ways out, while it is not approved
  perform set_config('request.jwt.claims', json_build_object('sub', sidd, 'role', 'authenticated')::text, true);
  update public.rks_invoice_approval_rules set starts_at = now() - interval '1 year' where tenant_id = rks;
  begin update public.invoices set published_to_portal = true where id = v; raise exception 'FAIL: published';
  exception when others then if sqlerrm !~ 'on the portal only after' then raise exception 'FAIL 7: %', sqlerrm; end if; end;
  begin perform public.allow_zoho_before_tax(v, 'proof'); raise exception 'FAIL: Zoho allowed';
  exception when others then if sqlerrm !~ 'to Zoho only after' then raise exception 'FAIL 7: %', sqlerrm; end if; end;
  begin perform public.create_ff_invoice_record((select ff_shipment_id from public.invoices where id = v), 'freight_and_locals', 'ZPROOF-1', 1, 'INR', 'Proof'); raise exception 'FAIL: recorded';
  exception when others then if sqlerrm ~ '^FAIL' then raise exception 'FAIL 7: %', sqlerrm; end if; end;
  if not (public.rks_invoice_approval_states(array[v]) -> 0 ->> 'hold')::boolean then raise exception 'FAIL 7: hold'; end if;
  done := done || '7 not on the portal, not to Zoho, no invoice typed in as a record'::text;

  -- the proforma itself, and the Tax Invoice made from it
  perform set_config('request.jwt.claims', json_build_object('sub', acc, 'role', 'authenticated')::text, true);
  a := public.rks_invoice_approval_send(v, 'Proforma');
  foreach b in array array[seema, sidd, rohit] loop
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    j := public.rks_invoice_approval_decide(a, true);
  end loop;
  select * into i from public.invoices where id = v;
  if j ->> 'result' <> 'approved' or i.locked_at is not null or (public.rks_invoice_approval_states(array[v]) -> 0 ->> 'hold')::boolean
     or (public.rks_invoice_approval_states(array[v]) -> 0 ->> 'needs_final')::boolean then raise exception 'FAIL 8: % %', j, public.rks_invoice_approval_states(array[v]); end if;
  begin perform public.create_tax_invoice(v); raise exception 'rollback8' using errcode = 'RK008'; exception when sqlstate 'RK008' then null; end;
  update public.rks_invoice_approval_rules set proforma_covers_tax = false where tenant_id = rks;
  begin perform public.create_tax_invoice(v); raise exception 'FAIL: covered though switched off';
  exception when others then if sqlerrm !~ 'not approved yet' then raise exception 'FAIL 8: %', sqlerrm; end if; end;
  done := done || '8 an approved proforma covers its Tax Invoice when the figures are the same (and can be switched off)'::text;

  perform set_config('request.jwt.claims', json_build_object('sub', acc, 'role', 'authenticated')::text, true);
  a := public.rks_invoice_approval_send(v, 'Tax Invoice');
  perform public.rks_invoice_approval_take_back(a);
  a := public.rks_invoice_approval_send(v, 'Tax Invoice');
  foreach b in array array[seema, sidd, rohit] loop
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    j := public.rks_invoice_approval_decide(a, true, null, (public._rks_appr_json(a) ->> 'seen'));
  end loop;
  select * into i from public.invoices where id = v;
  if not (j ->> 'final')::boolean or i.locked_at is null or i.doc_kind <> 'Tax Invoice' or i.invoice_no !~ '^RKS\d' then raise exception 'FAIL 9: % %', j, i.doc_kind; end if;
  if (select count(*) from public.rks_invoice_approval_steps where approval_id = a) <> 3 then raise exception 'FAIL 9: steps'; end if;
  done := done || format('9 the third approval makes it final (%s)', i.invoice_no);

  -- credit note
  perform set_config('request.jwt.claims', json_build_object('sub', acc, 'role', 'authenticated')::text, true);
  p := jsonb_build_object('doc_type', 'credit_note', 'against_invoice_id', v, 'ff_shipment_id', i.ff_shipment_id, 'party_id', i.party_id, 'currency', 'INR', 'invoice_date', current_date,
                          'lines', jsonb_build_array(jsonb_build_object('particulars', 'Proof', 'sac_code', '996521', 'qty', 1, 'uom', 'NOS', 'rate', 1, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', 0)));
  if i.currency = 'INR' then
    cn := public.save_invoice(p); perform public.set_note_reason(cn, 'Other', 'Proof');
    begin perform public.create_tax_invoice(cn); raise exception 'FAIL: note created';
    exception when others then if sqlerrm !~ 'credit note is not approved yet' then raise exception 'FAIL 10: %', sqlerrm; end if; end;
    a := public.rks_invoice_approval_send(cn);
    foreach b in array array[seema, sidd, rohit] loop
      perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true); j := public.rks_invoice_approval_decide(a, true);
    end loop;
    if (select locked_at from public.invoices where id = cn) is null then raise exception 'FAIL 10: %', j; end if;
    done := done || '10 credit note goes the same way'::text;
    -- the switch per document type
    perform set_config('request.jwt.claims', json_build_object('sub', acc, 'role', 'authenticated')::text, true);
    update public.rks_invoice_approval_rules set on_credit_note = false where tenant_id = rks;
    cn := public.save_invoice(p); perform public.set_note_reason(cn, 'Other', 'Proof'); perform public.create_tax_invoice(cn);
    done := done || '11 switched off for credit notes, they are created as before'::text;
  end if;

  if public._rks_appr_on('346b813c-572d-487a-ba55-e800f04753fd', 'Tax Invoice') or public._rks_appr_on('20a3e5df-6695-4991-9d50-5f7cadbd57f8', 'Tax Invoice') then raise exception 'FAIL 12'; end if;
  if has_table_privilege('authenticated', 'public.rks_invoice_approvals', 'select,insert,update,delete') or has_table_privilege('authenticated', 'public.rks_invoice_approval_steps', 'insert')
     or has_function_privilege('anon', 'public.rks_invoice_approval_list()', 'execute') or has_function_privilege('authenticated', 'public._rks_appr_ok(uuid,text)', 'execute') then raise exception 'FAIL 13'; end if;
  done := done || '12 Kinetic and Fedrex untouched'::text || '13 nobody can write the approvals directly'::text;
  raise exception '2650 PROOF OK: %', array_to_string(done, ' | ');
end $proof$;
