/* One bank payment for several invoices or bills (Siddharth, 24 Dec: "if we receive 1 payment from nitco for 5 invoices together", "Build it for both").
   1. A payment matched to a line of the live bank feed needs no payment advice file. That has been Ameya's rule since 19 Dec (2010) and _rks_pay_missing follows it, but guard_rks_receipt (1611) still
      refused every such match on RKS and Kinetic. The advice stays required for a payment that is not matched to a bank line, and the UTR for every payment.
   2. bank_open_docs: the open invoices of the customer who paid (or the bills of the vendor we paid), oldest first.
   3. bank_match_many: records the payment on each of them in one step, all or none, through the same functions as a single match, so every check on one invoice holds here too. */
create or replace function public.guard_rks_receipt() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if not public._rks_pay_rules(new.tenant_id) or coalesce(new.amount, 0) <= 0 then return new; end if;
  if coalesce(trim(new.reference), '') = '' then
    raise exception 'Enter the UTR / reference no. (for cash, the cash receipt no.). A payment is not marked without it.' using errcode = 'restrict_violation';
  end if;
  if coalesce(trim(new.proof_path), '') = '' and coalesce(current_setting('app.bank_match', true), '') <> '1' then
    raise exception 'Upload the payment advice (screenshot or PDF). A payment is not marked without it.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;

do $x$ declare d text := pg_get_functiondef('public.bank_record_receipt(text,uuid,numeric,date,text,text,numeric,text,text,text)'::regprocedure);
  a text := '  r := public.record_receipt('; b text := '  select name into v_me from public.profiles where id = auth.uid();'; begin
  if position(a in d) = 0 or position(b in d) = 0 then raise exception '3210: bank_record_receipt is not as expected'; end if;
  execute replace(replace(d, a, '  perform set_config(''app.bank_match'', ''1'', true); -- 3210: the bank line is the proof' || chr(10) || a), b, '  perform set_config(''app.bank_match'', '''', true);' || chr(10) || b); end $x$;

create or replace function public.bank_open_docs(p_txn text, p_q text default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); t public.zoho_bank_txns; v_q text := nullif(trim(coalesce(p_q, '')), ''); v_n text; v_w text; v_words text; v_payee text; v_cur text; v_rows jsonb;
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can match them.' using errcode = 'insufficient_privilege'; end if;
  select * into t from public.zoho_bank_txns where tenant_id = v_t and txn_id = p_txn and removed_at is null;
  if not found then raise exception 'That bank line is not in the feed (or Zoho removed it).' using errcode = 'no_data_found'; end if;
  v_n := public._bank_norm(v_q); v_w := '%' || lower(coalesce(v_q, '')) || '%'; v_cur := coalesce(nullif(t.currency, ''), 'INR'); v_payee := public._bank_norm(t.payee);
  v_words := ' ' || upper(regexp_replace(coalesce(t.payee, '') || ' ' || coalesce(t.description, ''), '[^A-Za-z]', ' ', 'g')) || ' ';
  if t.direction = 'in' then
    select jsonb_agg(q.x order by q.d nulls last, q.x ->> 'doc_no') into v_rows from (
      select i.invoice_date d, jsonb_build_object('id', i.id, 'doc_no', coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.proforma_no, ''), nullif(i.zoho_invoice_number, ''), '—'), 'kind', i.doc_kind,
          'party', i.party_name, 'date', i.invoice_date, 'booking_ref', coalesce(s.ref, b.booking_ref), 'count', coalesce(s.number_of_containers, b.container_qty::text), 'size', coalesce(s.size_of_container, b.container_type), 'type', s.container_type,
          'open', public._invoice_balance(i.id), 'taxable', i.subtotal, 'tds_done', (select coalesce(sum(r.tds_amount), 0) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null),
          'letter_in', i.tds_letter is not null or public._tds_letter_in(v_t, i.ff_shipment_id, i.booking_id)) x
        from public.invoices i left join public.ff_shipments s on s.id = i.ff_shipment_id left join public.bookings b on b.id = i.booking_id
       where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void')
         and coalesce(nullif(i.currency, ''), 'INR') = v_cur
         and ((i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Draft') or (i.doc_kind = 'Proforma' and coalesce(i.made_in_erp, false)))
         and case when v_q is null then coalesce(position(' ' || public._bank_name_key(i.party_name) || ' ' in v_words) > 0, false) or (length(v_payee) >= 5 and public._bank_norm(i.party_name) like v_payee || '%')
                  else lower(coalesce(i.party_name, '')) like v_w or (length(v_n) >= 3 and (public._bank_norm(i.erp_ref) like '%' || v_n || '%' or public._bank_norm(i.invoice_no) like '%' || v_n || '%' or public._bank_norm(i.proforma_no) like '%' || v_n || '%'
                       or public._bank_norm(s.ref) like '%' || v_n || '%' or public._bank_norm(s.hbl_no) like '%' || v_n || '%' or public._bank_norm(b.booking_ref) like '%' || v_n || '%')) end
         and public._invoice_balance(i.id) > 0.005
       order by i.invoice_date nulls last limit 80) q;
  else
    select jsonb_agg(q.x order by (q.x ->> 'settled')::boolean, q.d nulls last, q.x ->> 'doc_no') into v_rows from (
      select z.d, jsonb_build_object('id', z.src || ':' || z.ref, 'bill_source', z.src, 'bill_ref', z.ref, 'doc_no', z.no, 'kind', case when z.src = 'zoho' then 'Zoho bill' else 'Bill' end, 'party', z.party, 'date', z.d, 'booking_ref', s.ref,
          'count', s.number_of_containers, 'size', s.size_of_container, 'type', s.container_type, 'open', z.total - k.used, 'settled', z.settled) x
        from (select 'erp' src, v.id::text ref, coalesce(nullif(v.vendor_invoice_no, ''), nullif(v.bill_no, ''), '—') no, v.vendor_name party, v.bill_date d, round(coalesce(v.amount_inr, v.amount), 2) total, v.ff_shipment_id ff, v.paid_at is not null settled
                from public.vendor_bills v where v.tenant_id = v_t and coalesce(v.status, '') <> 'Rejected'
              union all
              select 'zoho', d.zoho_id, coalesce(nullif(d.number, ''), d.zoho_id), d.party_name, d.doc_date, round(case when coalesce(nullif(d.currency, ''), 'INR') = 'INR' then d.total else d.total * coalesce(nullif(d.exchange_rate, 0), 1) end, 2), d.ff_shipment_id, d.status = 'paid'
                from public.zoho_books_docs d where d.tenant_id = v_t and d.kind = 'bill' and d.removed_at is null and d.status not in ('void', 'draft') and coalesce(d.match_on, '') <> 'ERP') z
        left join public.ff_shipments s on s.id = z.ff
        cross join lateral (select coalesce(sum(l.amount), 0) used from public.bank_txn_links l where l.tenant_id = v_t and l.kind = 'bill' and l.bill_source = z.src and l.bill_ref = z.ref and l.removed_at is null) k
       where z.total - k.used > 0.005
         and case when v_q is null then coalesce(position(' ' || public._bank_name_key(z.party) || ' ' in v_words) > 0, false) or (length(v_payee) >= 5 and public._bank_norm(z.party) like v_payee || '%')
                  else lower(coalesce(z.party, '')) like v_w or (length(v_n) >= 3 and (public._bank_norm(z.no) like '%' || v_n || '%' or public._bank_norm(s.ref) like '%' || v_n || '%' or public._bank_norm(s.mbl_no) like '%' || v_n || '%')) end
       order by z.settled, z.d nulls last limit 80) q;
  end if;
  return jsonb_build_object('left', public._bank_txn_left(v_t, t.txn_id), 'rows', coalesce(v_rows, '[]'::jsonb));
end $$;
revoke all on function public.bank_open_docs(text, text) from public, anon; grant execute on function public.bank_open_docs(text, text) to authenticated;

create or replace function public.bank_match_many(p_txn text, p_items jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare t public.zoho_bank_txns; e jsonb; r jsonb; v_sum numeric := 0; v_amt numeric; v_no text; v_pend text[] := '{}'; v_tds numeric := 0; n int := 0; v_t uuid := public.auth_tenant_id();
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Tick at least one.' using errcode = 'restrict_violation'; end if;
  if jsonb_array_length(p_items) > 80 then raise exception 'At most 80 at once.' using errcode = 'restrict_violation'; end if;
  if (select count(*) <> count(distinct coalesce(x ->> 'invoice_id', (x ->> 'bill_source') || ':' || (x ->> 'bill_ref'))) from jsonb_array_elements(p_items) x) then raise exception 'The same one is ticked twice.' using errcode = 'restrict_violation'; end if;
  select sum(round(coalesce((x ->> 'amount')::numeric, 0), 2)) into v_sum from jsonb_array_elements(p_items) x;
  t := public._bank_take(p_txn, v_sum); -- who may do this, and never more than is left on the payment; the line stays locked until all are saved
  for e in select x from jsonb_array_elements(p_items) x loop
    v_amt := round(coalesce((e ->> 'amount')::numeric, 0), 2); n := n + 1;
    if t.direction = 'in' then
      select coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), nullif(i.proforma_no, ''), 'invoice') into v_no from public.invoices i where i.id = (e ->> 'invoice_id')::uuid and i.tenant_id = v_t;
      begin r := public.bank_record_receipt(p_txn, (e ->> 'invoice_id')::uuid, v_amt, null, null, null, round(coalesce((e ->> 'tds')::numeric, 0), 2), null, null, null);
      exception when others then raise exception 'Nothing was saved. %: %', coalesce(v_no, 'An invoice'), sqlerrm using errcode = 'restrict_violation'; end;
      v_tds := v_tds + coalesce((r ->> 'tds')::numeric, 0);
      if coalesce((r ->> 'tds_letter_pending')::boolean, false) then v_pend := v_pend || v_no; end if;
    else
      begin r := public.bank_link_booking(p_txn, null, v_amt, e ->> 'bill_source', e ->> 'bill_ref', null);
      exception when others then raise exception 'Nothing was saved. Bill %: %', coalesce(e ->> 'doc_no', ''), sqlerrm using errcode = 'restrict_violation'; end;
    end if;
  end loop;
  return jsonb_build_object('saved', n, 'amount', v_sum, 'tds', v_tds, 'pending', to_jsonb(v_pend), 'left', public._bank_txn_left(v_t, p_txn));
end $$;
revoke all on function public.bank_match_many(text, jsonb) from public, anon; grant execute on function public.bank_match_many(text, jsonb) to authenticated;
