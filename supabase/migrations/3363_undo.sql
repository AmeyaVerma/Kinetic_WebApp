-- Undo of 3363_line_invoice_once.sql
CREATE OR REPLACE FUNCTION public.line_invoice_add(p_ff uuid, p_kind text, p_path text, p_file_name text, p_size bigint, p_type text, p_vendor text DEFAULT NULL::text, p_vendor_no text DEFAULT NULL::text, p_invoice uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); s public.ff_shipments%rowtype; v_slot text; v_ver int; v_me text; v_file uuid; v_doc uuid; v_ext text;
begin
  if not public._purchase_doc_may_add() then raise exception 'You cannot upload purchase invoices.' using errcode = 'insufficient_privilege'; end if;
  v_slot := case p_kind when 'freight' then 'LINE_FREIGHT_INV' when 'local' then 'LINE_LOCAL_INV' end;
  if v_slot is null then raise exception 'Choose line freight or line local.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = v_t and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_invoice is not null and not exists (select 1 from public.invoices where id = p_invoice and tenant_id = v_t and ff_shipment_id = p_ff and type = 'AR' and deleted_at is null) then raise exception 'That sales invoice is not on this booking.' using errcode = 'restrict_violation'; end if;
  if p_invoice is not null and public._purchase_waiting(p_invoice) then raise exception 'That proforma is waiting for approval. Take it back to change its purchases.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_path, '') not like v_t::text || '/purchase-bills/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = p_path) then raise exception 'The file did not arrive. Upload it again.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only a PDF, JPG or PNG can be uploaded.' using errcode = 'check_violation'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = v_slot;
  select name into v_me from public.profiles where id = auth.uid();
  v_ext := lower(substring(coalesce(p_file_name, '') from '\.([A-Za-z0-9]{1,5})$'));
  perform set_config('app.key_change', '1', true);
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name)
  values (v_t, p_ff, v_slot, v_ver, 'upload', 'Uploaded', regexp_replace(s.ref, '[^A-Za-z0-9]+', '-', 'g') || '_' || v_slot || '_v' || v_ver || case when v_ext is not null then '.' || v_ext else '' end, p_type, p_size, p_path, auth.uid(), coalesce(v_me, 'Staff'))
  returning id into v_file;
  perform set_config('app.key_change', '', true);
  update public.sales_purchase_docs set file_name = left(coalesce(nullif(trim(p_file_name), ''), file_name), 200), vendor = coalesce(nullif(left(trim(coalesce(p_vendor, '')), 200), ''), vendor), vendor_invoice_no = nullif(left(trim(coalesce(p_vendor_no, '')), 100), '')
   where source_file_id = v_file returning id into v_doc;
  if p_invoice is not null then perform public._purchase_link(v_doc, p_invoice); end if;
  return v_doc;
end $function$
;

CREATE OR REPLACE FUNCTION public.purchase_doc_details_set(p_doc uuid, p jsonb, p_checked boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d public.sales_purchase_docs%rowtype; v_num numeric; k text; v_me text;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not (public._purchase_doc_may_open() or (public._purchase_doc_may_add() and d.uploaded_by = auth.uid())) then raise exception 'You cannot change this purchase invoice.' using errcode = 'insufficient_privilege'; end if;
  if not p_checked and (d.inv_checked_at is not null or d.inv_read is not null) then return; end if;
  foreach k in array array['taxable', 'gst', 'total'] loop
    v_num := nullif(p ->> k, '')::numeric; if v_num is not null and (v_num < 0 or v_num > 1000000000) then raise exception 'The amounts are not right.' using errcode = 'check_violation'; end if;
  end loop;
  if nullif(p ->> 'currency', '') is not null and p ->> 'currency' not in ('INR', 'USD', 'EUR') then raise exception 'Choose INR, USD or EUR.' using errcode = 'check_violation'; end if;
  if length(coalesce(p ->> 'charges', '')) > 20000 or length(coalesce(p ->> 'boxes', '')) > 10000 then raise exception 'Too much was read from this file.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.sales_purchase_docs set
    vendor = case when p_checked then coalesce(nullif(left(trim(coalesce(p ->> 'vendor', '')), 200), ''), vendor) else coalesce(vendor, nullif(left(p ->> 'vendor', 200), '')) end,
    vendor_invoice_no = case when p_checked then nullif(left(trim(coalesce(p ->> 'no', '')), 100), '') else coalesce(vendor_invoice_no, nullif(left(p ->> 'no', 100), '')) end,
    inv_date = nullif(p ->> 'date', '')::date, inv_due = nullif(p ->> 'due', '')::date, inv_currency = case when nullif(p ->> 'total', '') is not null then coalesce(nullif(p ->> 'currency', ''), 'INR') end,
    inv_taxable = nullif(p ->> 'taxable', '')::numeric, inv_gst = nullif(p ->> 'gst', '')::numeric, inv_total = nullif(p ->> 'total', '')::numeric,
    inv_read = case when p ? 'charges' or inv_read is null then jsonb_build_object('charges', coalesce(p -> 'charges', '[]'), 'boxes', coalesce(p -> 'boxes', '[]'), 'bl', p ->> 'bl', 'text', left(p ->> 'text', 2000)) else inv_read end,
    inv_checked_by = case when p_checked then coalesce(v_me, 'Staff') end, inv_checked_at = case when p_checked then now() end
   where id = d.id;
end $function$
;

CREATE OR REPLACE FUNCTION public.purchase_docs_list(p_ff uuid DEFAULT NULL::uuid, p_booking uuid DEFAULT NULL::uuid, p_invoice uuid DEFAULT NULL::uuid, p_all boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_open boolean := public._purchase_doc_may_open(); v_add boolean := public._purchase_doc_may_add(); v_link boolean := public.zoho_books_can_view(); v_pay boolean := public.bank_match_can();
begin
  if not v_open and not v_add then return jsonb_build_object('may_add', false, 'may_link', false, 'may_pay', false, 'docs', '[]'::jsonb); end if;
  return jsonb_build_object('may_add', v_add, 'may_link', v_link, 'may_pay', v_pay, 'docs', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (select d.created_at, jsonb_build_object(
      'id', d.id, 'kind', d.kind, 'sales', sl.j, 'invoice_id', sl.j -> 0 ->> 'id', 'invoice_ref', sl.j -> 0 ->> 'ref',
      'ff_id', d.ff_shipment_id, 'booking_ref', coalesce((select s.ref from public.ff_shipments s where s.id = d.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = d.booking_id)),
      'file_name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end,
      'path', case when v_open or d.uploaded_by = auth.uid() then d.path end,
      'vendor', case when v_open or d.uploaded_by = auth.uid() then d.vendor end, 'vendor_invoice_no', case when v_open or d.uploaded_by = auth.uid() then d.vendor_invoice_no end,
      'by', d.uploaded_by_name, 'read', d.inv_read is not null, 'may_edit', v_open or (v_add and d.uploaded_by = auth.uid()),
      'inv', case when (v_open or d.uploaded_by = auth.uid()) and d.inv_read is not null then jsonb_build_object('date', d.inv_date, 'due', d.inv_due, 'currency', d.inv_currency, 'taxable', d.inv_taxable, 'gst', d.inv_gst, 'total', d.inv_total, 'checked_by', d.inv_checked_by,
          'bl', d.inv_read ->> 'bl', 'boxes', d.inv_read -> 'boxes', 'charges', d.inv_read -> 'charges') end,
      'rate_notes', case when (v_open or d.uploaded_by = auth.uid()) and p.n = 0 and d.created_at > now() - interval '45 days' then to_jsonb(public._line_charge_notes(v_t, d.vendor, d.inv_read -> 'charges', d.ff_shipment_id, d.booking_id, d.id, d.created_at, true)) end,
      'buy_note', case when public.is_admin() then public._purchase_buy_note(d.id) end, 'at', d.created_at, 'confirmed', d.confirmed_at is not null, 'paid', p.n > 0, 'payments', case when v_pay then p.j else '[]'::jsonb end,
      'may_remove', d.zoho_bill_id is null and p.n = 0 and (public.is_admin() or d.uploaded_by = auth.uid()),
      'zoho', case when d.zoho_bill_id is null then null when v_link then (select jsonb_build_object('id', z.zoho_id, 'number', z.number, 'party', z.party_name, 'status', z.status, 'currency', z.currency, 'total', z.total)
                 from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.zoho_id = d.zoho_bill_id) else jsonb_build_object('id', d.zoho_bill_id) end) j
    from public.sales_purchase_docs d
    cross join lateral (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'ref', coalesce(i.erp_ref, i.invoice_no), 'confirmed', l.confirmed_at is not null) order by l.created_at), '[]'::jsonb) j
        from public.sales_purchase_links l join public.invoices i on i.id = l.invoice_id where l.doc_id = d.id and i.deleted_at is null) sl
    cross join lateral (select count(*) n, coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'date', t.date, 'amount', k.amount, 'payee', t.payee, 'reference', t.reference) order by t.date), '[]'::jsonb) j
        from public.bank_txn_links k join public.zoho_bank_txns t on t.tenant_id = k.tenant_id and t.txn_id = k.txn_id where k.purchase_doc_id = d.id and k.removed_at is null) p
   where d.tenant_id = v_t and d.removed_at is null
     and (p_all or (p_ff is not null and d.ff_shipment_id = p_ff) or (p_booking is not null and d.booking_id = p_booking) or (p_invoice is not null and exists (select 1 from public.sales_purchase_links l where l.doc_id = d.id and l.invoice_id = p_invoice)))
   order by d.created_at desc limit 500) x), '[]'::jsonb));
end $function$
;

CREATE OR REPLACE FUNCTION public.sales_yet_to_make()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when auth.uid() is null or not (public._purchase_doc_may_add() or public._purchase_doc_may_open()) then null else coalesce(jsonb_agg(x.j order by x.since, x.ref), '[]'::jsonb) end from (
    select min(d.created_at) since, coalesce(s.ref, b.booking_ref) ref, jsonb_build_object('ff_id', s.id, 'booking_ref', b.booking_ref, 'ref', coalesce(s.ref, b.booking_ref), 'customer', coalesce(s.customer_name, b.booking_party_name), 'line', coalesce(s.line_name, b.shipping_line),
             'freight', count(*) filter (where d.kind = 'freight'), 'local', count(*) filter (where d.kind = 'local'), 'other', count(*) filter (where d.kind = 'other'), 'since', (min(d.created_at) at time zone 'Asia/Kolkata')::date,
             'days', (now() at time zone 'Asia/Kolkata')::date - (min(d.created_at) at time zone 'Asia/Kolkata')::date) j
      from public.sales_purchase_docs d left join public.ff_shipments s on s.id = d.ff_shipment_id left join public.bookings b on b.id = d.booking_id and d.ff_shipment_id is null
     where d.tenant_id = public.auth_tenant_id() and d.removed_at is null and d.confirmed_at is not null
       and (s.id is not null and s.deleted_at is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled' or b.id is not null and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false))
       and not exists (select 1 from public.sales_purchase_links l join public.invoices i on i.id = l.invoice_id where l.doc_id = d.id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void'))
     group by s.id, s.ref, s.customer_name, s.line_name, b.id, b.booking_ref, b.booking_party_name, b.shipping_line) x $function$
;

drop function if exists public.line_invoice_of_file(text);
drop trigger if exists purchase_doc_once on public.sales_purchase_docs;
drop function if exists public.tg_purchase_doc_once();
drop function if exists public._purchase_refuse_copy(uuid,uuid,uuid,text,bigint,text,text,uuid);
