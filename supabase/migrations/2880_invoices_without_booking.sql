-- Siddharth, 23 Dec: invoices, purchases, credit and debit notes without a booking; each links to its Zoho payment, a purchase connects to any sales invoice.
alter table public.sales_purchase_docs drop constraint if exists sales_purchase_docs_check;
alter table public.sales_purchase_docs add constraint sales_purchase_docs_check check (num_nonnulls(ff_shipment_id, booking_id) <= 1);
alter table public.bank_txn_links drop constraint if exists bank_txn_links_kind_check;
alter table public.bank_txn_links add constraint bank_txn_links_kind_check check (kind = any (array['receipt', 'booking', 'bill', 'salary', 'purchase', 'refund']));
alter table public.bank_txn_links drop constraint if exists bank_txn_links_out_check;
alter table public.bank_txn_links add constraint bank_txn_links_out_check check (kind not in ('purchase', 'refund') or direction = 'out');

/* p_ff / p_booking: one booking; p_invoice: one sales invoice; p_all: the whole company (Invoicing > Purchases). With none of them: only what this person may do. */
drop function if exists public.purchase_docs_list(uuid, uuid);
create or replace function public.purchase_docs_list(p_ff uuid default null, p_booking uuid default null, p_invoice uuid default null, p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_open boolean := public._purchase_doc_may_open(); v_add boolean := public._purchase_doc_may_add(); v_link boolean := public.zoho_books_can_view(); v_pay boolean := public.bank_match_can();
begin
  if not v_open and not v_add then return jsonb_build_object('may_add', false, 'may_link', false, 'may_pay', false, 'docs', '[]'::jsonb); end if;
  return jsonb_build_object('may_add', v_add, 'may_link', v_link, 'may_pay', v_pay, 'docs', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (select d.created_at, jsonb_build_object(
      'id', d.id, 'invoice_id', d.invoice_id, 'invoice_ref', (select coalesce(i.erp_ref, i.invoice_no) from public.invoices i where i.id = d.invoice_id),
      'ff_id', d.ff_shipment_id, 'booking_ref', coalesce((select s.ref from public.ff_shipments s where s.id = d.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = d.booking_id)),
      'file_name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end,
      'path', case when v_open or d.uploaded_by = auth.uid() then d.path end,
      'vendor', case when v_open or d.uploaded_by = auth.uid() then d.vendor end, 'vendor_invoice_no', case when v_open or d.uploaded_by = auth.uid() then d.vendor_invoice_no end,
      'by', d.uploaded_by_name, 'at', d.created_at, 'confirmed', d.confirmed_at is not null, 'paid', p.n > 0, 'payments', case when v_pay then p.j else '[]'::jsonb end,
      'may_remove', d.zoho_bill_id is null and p.n = 0 and (public.is_admin() or d.uploaded_by = auth.uid()),
      'zoho', case when d.zoho_bill_id is null then null when v_link then (select jsonb_build_object('id', z.zoho_id, 'number', z.number, 'party', z.party_name, 'status', z.status, 'currency', z.currency, 'total', z.total)
                 from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.zoho_id = d.zoho_bill_id) else jsonb_build_object('id', d.zoho_bill_id) end) j
    from public.sales_purchase_docs d
    cross join lateral (select count(*) n, coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'date', t.date, 'amount', k.amount, 'payee', t.payee, 'reference', t.reference) order by t.date), '[]'::jsonb) j
        from public.bank_txn_links k join public.zoho_bank_txns t on t.tenant_id = k.tenant_id and t.txn_id = k.txn_id where k.purchase_doc_id = d.id and k.removed_at is null) p
   where d.tenant_id = v_t and d.removed_at is null
     and (p_all or (p_ff is not null and d.ff_shipment_id = p_ff) or (p_booking is not null and d.booking_id = p_booking) or (p_invoice is not null and d.invoice_id = p_invoice))
   order by d.created_at desc limit 500) x), '[]'::jsonb));
end $$;

create or replace function public.purchase_doc_add(p_invoice uuid, p_ff uuid, p_booking uuid, p_path text, p_file_name text, p_vendor text default null, p_vendor_no text default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); i public.invoices%rowtype; v_ff uuid := p_ff; v_bk uuid := p_booking; v_id uuid; v_me text;
begin
  if not public._purchase_doc_may_add() then raise exception 'You cannot upload purchase invoices.' using errcode = 'insufficient_privilege'; end if;
  if p_invoice is not null then
    select * into i from public.invoices where id = p_invoice and tenant_id = v_t and type = 'AR' and deleted_at is null;
    if not found then raise exception 'That sales invoice does not exist.' using errcode = 'no_data_found'; end if;
    v_ff := i.ff_shipment_id; v_bk := case when i.ff_shipment_id is null then i.booking_id end;
  end if;
  if v_ff is not null then
    v_bk := null;
    if not exists (select 1 from public.ff_shipments where id = v_ff and tenant_id = v_t and deleted_at is null) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  elsif v_bk is not null and not exists (select 1 from public.bookings where id = v_bk and tenant_id = v_t) then
    raise exception 'That booking does not exist.' using errcode = 'no_data_found';
  end if;
  if coalesce(p_path, '') not like v_t::text || '/purchase-bills/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = p_path) then
    raise exception 'The file did not arrive. Upload it again.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.sales_purchase_docs (tenant_id, invoice_id, ff_shipment_id, booking_id, path, file_name, vendor, vendor_invoice_no, uploaded_by, uploaded_by_name)
  values (v_t, p_invoice, v_ff, v_bk, p_path, left(coalesce(nullif(trim(p_file_name), ''), 'Purchase invoice'), 200), nullif(left(trim(coalesce(p_vendor, '')), 200), ''), nullif(left(trim(coalesce(p_vendor_no, '')), 100), ''), auth.uid(), coalesce(v_me, 'Staff'))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.purchase_doc_pay(p_doc uuid, p_txn text, p_amount numeric) returns text
language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype; j jsonb; t public.zoho_bank_txns; v_note text; v_me text;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if d.confirmed_at is null then raise exception 'It joins the purchases once the proforma is approved. Link the payment then.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.zoho_bank_txns where tenant_id = d.tenant_id and txn_id = p_txn and direction <> 'out') then raise exception 'Pick a payment made, not money received.' using errcode = 'restrict_violation'; end if;
  v_note := left('Purchase invoice ' || coalesce(d.vendor_invoice_no, d.file_name), 200);
  if d.ff_shipment_id is not null or d.zoho_bill_id is not null then
    j := public.bank_link_booking(p_txn, d.ff_shipment_id, round(p_amount, 2), case when d.zoho_bill_id is not null then 'zoho' end, d.zoho_bill_id, v_note);
    update public.bank_txn_links set purchase_doc_id = d.id where id = (j ->> 'link')::uuid;
  else
    t := public._bank_take(p_txn, round(p_amount, 2));
    select name into v_me from public.profiles where id = auth.uid();
    insert into public.bank_txn_links (tenant_id, txn_id, direction, kind, amount, purchase_doc_id, doc_no, party, note, created_by_name)
    values (t.tenant_id, t.txn_id, 'out', 'purchase', round(p_amount, 2), d.id, coalesce(d.vendor_invoice_no, d.file_name), d.vendor, v_note, coalesce(v_me, 'Finance'));
  end if;
  return 'Payment linked.';
end $$;

/* The sales invoices a purchase can be connected to: its own booking's, or any if it has no booking. */
create or replace function public.purchase_doc_sales(p_doc uuid, p_q text default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); d public.sales_purchase_docs%rowtype; v_q text := '%' || replace(replace(replace(trim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if not public._purchase_doc_may_add() then raise exception 'You cannot change purchase invoices.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = v_t;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  return coalesce((select jsonb_agg(x.j) from (select jsonb_build_object('id', i.id, 'ref', coalesce(i.erp_ref, i.invoice_no), 'kind', i.doc_kind, 'party', i.party_name, 'date', i.invoice_date,
             'booking', coalesce((select s.ref from public.ff_shipments s where s.id = i.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = i.booking_id))) j
      from public.invoices i where i.tenant_id = v_t and i.type = 'AR' and i.made_in_erp and i.deleted_at is null and i.doc_kind <> 'Credit Note' and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and (d.ff_shipment_id is null or i.ff_shipment_id = d.ff_shipment_id) and (d.booking_id is null or i.booking_id = d.booking_id)
       and (trim(coalesce(p_q, '')) = '' or i.erp_ref ilike v_q or i.invoice_no ilike v_q or i.party_name ilike v_q or exists (select 1 from public.ff_shipments s where s.id = i.ff_shipment_id and s.ref ilike v_q))
     order by i.created_at desc limit 15) x), '[]'::jsonb);
end $$;

/* Connect a purchase to a sales invoice (null = disconnect). A purchase with no booking takes the sales invoice's booking. */
create or replace function public.purchase_doc_connect(p_doc uuid, p_invoice uuid) returns text
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); d public.sales_purchase_docs%rowtype; i public.invoices%rowtype;
begin
  if not public._purchase_doc_may_add() then raise exception 'You cannot change purchase invoices.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = v_t and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if d.confirmed_at is null then raise exception 'It waits with its proforma. Remove it there, or wait for the approval.' using errcode = 'restrict_violation'; end if;
  if p_invoice is null then update public.sales_purchase_docs set invoice_id = null where id = d.id; return 'Disconnected.'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = v_t and type = 'AR' and deleted_at is null and doc_kind <> 'Credit Note';
  if not found then raise exception 'That sales invoice does not exist.' using errcode = 'no_data_found'; end if;
  if (d.ff_shipment_id is not null and d.ff_shipment_id is distinct from i.ff_shipment_id) or (d.booking_id is not null and d.booking_id is distinct from i.booking_id) then
    raise exception 'That sales invoice is on another booking.' using errcode = 'restrict_violation';
  end if;
  update public.sales_purchase_docs set invoice_id = i.id, ff_shipment_id = i.ff_shipment_id, booking_id = case when i.ff_shipment_id is null then i.booking_id end where id = d.id;
  return 'Connected to ' || coalesce(i.erp_ref, i.invoice_no, 'the sales invoice') || '.';
end $$;

/* A sales invoice and its Zoho payments: money in; for a created credit note, money refunded. */
create or replace function public.invoice_payment_state(p_invoice uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); i public.invoices%rowtype; v_cn boolean; v_open numeric; v_ok boolean;
begin
  select * into i from public.invoices where id = p_invoice and tenant_id = v_t and type = 'AR' and deleted_at is null;
  if not found or not public.bank_match_can() then return jsonb_build_object('may', false, 'linked', '[]'::jsonb); end if;
  v_cn := i.doc_kind = 'Credit Note';
  v_open := case when v_cn then coalesce(i.grand_total, 0) - coalesce((select sum(k.amount) from public.bank_txn_links k where k.invoice_id = i.id and k.kind = 'refund' and k.removed_at is null), 0) else public._invoice_balance(i.id) end;
  v_ok := coalesce(i.status, '') not in ('Cancelled', 'Void') and v_open > 0.005 and case when v_cn then i.locked_at is not null
            else (i.doc_kind = 'Proforma' and i.made_in_erp) or (i.doc_kind in ('Tax Invoice', 'Debit Note') and i.status <> 'Draft') end
            and (v_cn or public.acc_gate('acc.receipts.use', public.can_write_accounts()));
  return jsonb_build_object('may', v_ok, 'direction', case when v_cn then 'out' else 'in' end, 'open', v_open, 'currency', coalesce(i.currency, 'INR'), 'admin', public.is_admin(),
    'linked', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'date', t.date, 'amount', k.amount, 'payee', t.payee, 'reference', t.reference) order by t.date)
        from public.bank_txn_links k join public.zoho_bank_txns t on t.tenant_id = k.tenant_id and t.txn_id = k.txn_id where k.tenant_id = v_t and k.invoice_id = i.id and k.removed_at is null), '[]'::jsonb));
end $$;

create or replace function public.invoice_payment_lines(p_invoice uuid, p_q text default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); i public.invoices%rowtype; v_s text := trim(coalesce(p_q, '')); v_q text; v_n text; v_v text; v_dir text; v_open numeric;
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can link payments.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = v_t and deleted_at is null;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  v_dir := case when i.doc_kind = 'Credit Note' then 'out' else 'in' end;
  v_open := case when i.doc_kind = 'Credit Note' then i.grand_total else public._invoice_balance(i.id) end;
  v_q := '%' || replace(replace(replace(v_s, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_n := case when replace(v_s, ',', '') ~ '^\d+(\.\d+)?$' then replace(v_s, ',', '') end;
  v_v := lower(split_part(coalesce(trim(i.party_name), ''), ' ', 1));
  return coalesce((select jsonb_agg(x.j) from (
    select jsonb_build_object('id', t.txn_id, 'date', t.date, 'amount', t.amount, 'left', f.l, 'payee', coalesce(nullif(t.payee, ''), t.description), 'reference', t.reference, 'currency', t.currency) j
      from public.zoho_bank_txns t cross join lateral (select public._bank_txn_left(t.tenant_id, t.txn_id) l) f
     where t.tenant_id = v_t and t.direction = v_dir and t.removed_at is null and f.l > 0.005 and coalesce(nullif(t.currency, ''), 'INR') = coalesce(nullif(i.currency, ''), 'INR')
       and (v_s = '' or t.payee ilike v_q or t.reference ilike v_q or t.description ilike v_q or (v_n is not null and trim(to_char(t.amount, 'FM999999999990.00')) like v_n || '%'))
     order by (abs(f.l - v_open) < 1) desc, (length(v_v) > 2 and lower(coalesce(t.payee, '') || ' ' || coalesce(t.description, '')) like '%' || v_v || '%') desc, t.date desc limit 15) x), '[]'::jsonb);
end $$;

create or replace function public.invoice_payment_link(p_invoice uuid, p_txn text, p_amount numeric) returns text
language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; t public.zoho_bank_txns; j jsonb; s jsonb; v_me text;
begin
  select * into i from public.invoices where id = p_invoice and tenant_id = public.auth_tenant_id() and deleted_at is null for update;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  s := public.invoice_payment_state(i.id);
  if not coalesce((s ->> 'may')::boolean, false) then raise exception 'No payment can be linked to this now.' using errcode = 'restrict_violation'; end if;
  if i.doc_kind <> 'Credit Note' then
    j := public.bank_record_receipt(p_txn, i.id, round(p_amount, 2), null, null, null, 0, null, null, null);
    return 'Payment linked and recorded.' || case when coalesce((j ->> 'tds')::numeric, 0) > 0 then ' TDS of ' || to_char((j ->> 'tds')::numeric, 'FM99999999990.00') || ' was taken for the difference.' else '' end;
  end if;
  if p_amount > (s ->> 'open')::numeric + 0.005 then raise exception 'That is more than is left on the credit note (%).', to_char((s ->> 'open')::numeric, 'FM99999999990.00') using errcode = 'restrict_violation'; end if;
  t := public._bank_take(p_txn, round(p_amount, 2));
  if t.direction <> 'out' then raise exception 'A credit note is refunded with money out.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.bank_txn_links (tenant_id, txn_id, direction, kind, amount, booking_id, invoice_id, doc_no, party, note, created_by_name)
  values (t.tenant_id, t.txn_id, 'out', 'refund', round(p_amount, 2), i.ff_shipment_id, i.id, coalesce(i.erp_ref, i.invoice_no), i.party_name, 'Refund of credit note ' || coalesce(i.erp_ref, i.invoice_no, ''), coalesce(v_me, 'Finance'));
  return 'Refund linked.';
end $$;

create or replace function public.tg_purchase_docs_on_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare u record;
begin
  for u in with d as (update public.sales_purchase_docs set confirmed_at = now() where invoice_id = new.invoice_id and confirmed_at is null and removed_at is null returning uploaded_by, ff_shipment_id)
           select d.uploaded_by, d.ff_shipment_id, count(*) n from d group by 1, 2 loop
    perform public.notify_user(new.tenant_id, u.uploaded_by, 'request_decided', 'Purchase invoice added to ' || coalesce((select ref from public.ff_shipments where id = u.ff_shipment_id), 'your purchases'),
      case when u.n > 1 then u.n || ' purchase invoices' else 'It' end || ' came in with ' || coalesce(new.sent_ref, 'the approved proforma') || '. Link the Zoho payment.',
      case when u.ff_shipment_id is null then '/accounts?tab=purchases' else '/freight/' || u.ff_shipment_id || '?tab=invoicing' end);
  end loop;
  return null;
end $$;

revoke all on function public.purchase_docs_list(uuid, uuid, uuid, boolean), public.purchase_doc_sales(uuid, text), public.purchase_doc_connect(uuid, uuid), public.invoice_payment_state(uuid), public.invoice_payment_lines(uuid, text), public.invoice_payment_link(uuid, text, numeric) from public, anon;
grant execute on function public.purchase_docs_list(uuid, uuid, uuid, boolean), public.purchase_doc_sales(uuid, text), public.purchase_doc_connect(uuid, uuid), public.invoice_payment_state(uuid), public.invoice_payment_lines(uuid, text), public.invoice_payment_link(uuid, text, numeric) to authenticated;
