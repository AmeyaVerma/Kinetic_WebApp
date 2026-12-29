-- 4027 · Late papers on a closed booking, the same line invoice twice, port invoices in Purchases and Payables (RKS and Kinetic)
-- 1. A closed booking takes a NEW line invoice, payment advice or TDS declaration from someone with the payments tick (acc.receipts.use). Nothing else opens, the close stays, the second line freight invoice is still refused.
-- 2. RKS: the identical file is not filed twice as a line invoice of one booking, whatever it is called (Kinetic had this from 3660). The message no longer says "rename the file".
-- 3. Kinetic: a port invoice names its bookings in Purchases, and vendor and port invoices entered here that are not paid stand in Finance, Payables.
-- Undo: 4027_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4027 and signature = '(done)') then raise exception '4027 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
insert into public._functions_before (migration, signature, body)
select 4027, f, pg_get_functiondef(f::regprocedure) from unnest(array['public.guard_closed_booking()',
  'public.rks_tds_letter_paid_trg()',
  'public._purchase_refuse_same_file(uuid,uuid,uuid,text,text,text,uuid)',
  'public._purchase_refuse_copy(uuid,uuid,uuid,text,bigint,text,text,uuid)',
  'public.purchase_docs_list(uuid,uuid,uuid,boolean)',
  'public.fin_staff_ap(text,date,date)']) f;

CREATE OR REPLACE FUNCTION public.guard_closed_booking()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_row jsonb; v_ff uuid; v_ff2 uuid; v_hit uuid;
begin
  if auth.uid() is null or coalesce(current_setting('app.booking_close', true), '') = '1' then return coalesce(new, old); end if;
  v_row := to_jsonb(coalesce(old, new));
  if tg_argv[0] = 'self' then v_ff := (v_row ->> 'id')::uuid;
  elsif tg_argv[0] = 'ff' then v_ff := nullif(v_row ->> 'ff_shipment_id', '')::uuid; if tg_op = 'UPDATE' then v_ff2 := nullif(to_jsonb(new) ->> 'ff_shipment_id', '')::uuid; end if;
  elsif tg_argv[0] = 'rate' then select l.ff_shipment_id into v_ff from public.ff_rate_lines l where l.id = nullif(v_row ->> 'rate_line_id', '')::uuid;
  elsif tg_argv[0] = 'invoice' then select i.ff_shipment_id into v_ff from public.invoices i where i.id = nullif(v_row ->> 'invoice_id', '')::uuid;
  end if;
  if v_ff is not null and public.ff_booking_locked(v_ff) then v_hit := v_ff;
  elsif v_ff2 is not null and v_ff2 is distinct from v_ff and public.ff_booking_locked(v_ff2) then v_hit := v_ff2;
  end if;
  if v_hit is not null then
    -- 1016: on RKS an Admin changes a closed booking directly; nobody else can
    if public.ff_rules_tenant((select s.tenant_id from public.ff_shipments s where s.id = v_hit)) then -- 1020: Kinetic freight too
      if public.auth_role() = 'admin' then return coalesce(new, old); end if;
      -- 4027: Accounts may still ADD a paper that comes late (line invoice, payment advice, TDS declaration). Only a new file, and only these; the booking stays closed
      if tg_op = 'INSERT' and tg_table_name = 'ff_doc_files' and coalesce(v_row ->> 'slot', '') in ('LINE_FREIGHT_INV', 'LINE_LOCAL_INV', 'PAYMENT_PROOF', 'TDS_LETTER')
         and v_row ->> 'kind' = 'upload' and v_row ->> 'deleted_at' is null and not coalesce((v_row ->> 'visible_to_portal')::boolean, false) and public.can('acc.receipts.use') then return new; end if;
      raise exception 'This booking is closed. Only an Admin can change it.' using errcode = 'restrict_violation';
    end if;
    raise exception 'This booking is closed and read-only. Use "Request edit" to ask an Admin to open it.' using errcode = 'restrict_violation';
  end if;
  return coalesce(new, old);
end $function$;

CREATE OR REPLACE FUNCTION public.rks_tds_letter_paid_trg()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_shut text := coalesce(current_setting('app.booking_close', true), '');
begin
  if new.slot <> 'TDS_LETTER' or new.deleted_at is not null or new.ff_shipment_id is null or not public._rks_pay_rules(new.tenant_id) then return new; end if;
  if public.ff_booking_locked(new.ff_shipment_id) then perform set_config('app.booking_close', '1', true); end if; -- 4027: a declaration that comes after the close
  update public.invoices i set paid_at = now(), status = 'Paid', paid_marked_by = coalesce(i.paid_marked_by, 'TDS declaration'), paid_approved_by = coalesce(i.paid_approved_by, 'TDS declaration'),
         paid_amount = (select sum(r.amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null)
   where i.tenant_id = new.tenant_id and i.ff_shipment_id = new.ff_shipment_id and i.type = 'AR' and i.deleted_at is null
     and i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Paid', 'Cancelled', 'Void', 'Draft')
     and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null)
     and public._invoice_balance(i.id) <= 0.005
     and not public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id);
  perform set_config('app.booking_close', v_shut, true);
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public._purchase_refuse_same_file(p_tenant uuid, p_ff uuid, p_booking uuid, p_path text, p_vendor text, p_no text, p_except uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x record; v_tag text; v_size text;
begin
  if not public.feature_on(p_tenant, 'purchase_once') or coalesce(p_ff, p_booking) is null then return; end if;
  select nullif(btrim(o.metadata ->> 'eTag', '" '), ''), o.metadata ->> 'size' into v_tag, v_size from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = p_path;
  if v_tag is not null then
    select d.vendor_invoice_no, d.file_name, d.uploaded_by_name, d.created_at into x from public.sales_purchase_docs d join storage.objects o on o.bucket_id = 'ff-doc-files' and o.name = d.path
     where d.tenant_id = p_tenant and d.removed_at is null and d.id is distinct from p_except and (p_ff is not null and d.ff_shipment_id = p_ff or p_ff is null and d.booking_id = p_booking)
       and btrim(o.metadata ->> 'eTag', '" ') = v_tag and o.metadata ->> 'size' is not distinct from v_size order by d.created_at limit 1;
    if found then
      raise exception 'This file is already on the booking: %, uploaded by % on %. It was not added again. If it holds two invoices, save each one as its own file.', coalesce(x.vendor_invoice_no, x.file_name), x.uploaded_by_name, to_char(x.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY') using errcode = 'unique_violation';
    end if;
  end if;
  if not public._kl_feature(p_tenant, 'purchase_once') then return; end if; -- 4027: RKS too for the file itself; port invoices are Kinetic's
  select i.invoice_no, i.created_by_name, i.created_at into x from public.kl_port_invoices i
   where i.tenant_id = p_tenant and i.removed_at is null and length(public._purchase_tight(p_no)) >= 3 and public._purchase_tight(i.invoice_no) = public._purchase_tight(p_no)
     and (nullif(trim(coalesce(p_vendor, '')), '') is null or left(public._purchase_tight(i.vendor), 6) = left(public._purchase_tight(p_vendor), 6)) limit 1;
  if found then
    raise exception '% is already split over its bookings, saved by % on %. It was not added again.', x.invoice_no, coalesce(x.created_by_name, 'somebody'), to_char(x.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY') using errcode = 'unique_violation';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public._purchase_refuse_copy(p_tenant uuid, p_ff uuid, p_booking uuid, p_file text, p_size bigint, p_vendor text, p_no text, p_except uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare x record;
begin
  if not public.feature_on(p_tenant, 'purchase_once') or coalesce(p_ff, p_booking) is null then return; end if;
  select d.file_name, d.vendor_invoice_no, d.uploaded_by_name, d.created_at into x from public.sales_purchase_docs d left join public.ff_doc_files f on f.id = d.source_file_id
   where d.tenant_id = p_tenant and d.removed_at is null and d.id is distinct from p_except and (p_ff is not null and d.ff_shipment_id = p_ff or p_ff is null and d.booking_id = p_booking)
     and public._purchase_same(p_no, p_file, p_size, p_vendor, d.vendor_invoice_no, d.file_name, f.size_bytes::bigint, d.vendor)
   order by d.created_at limit 1;
  if found then
    raise exception 'This line invoice is already on the booking: %, uploaded by % on %. It was not added again.%', coalesce(x.vendor_invoice_no, x.file_name), x.uploaded_by_name, to_char(x.created_at at time zone 'Asia/Kolkata', 'DD Mon YYYY'),
      case when public._purchase_tight(p_no) is null or x.vendor_invoice_no is null then ' If it is a different invoice, add it on Invoicing, + Add, Purchase, and type the invoice number of each: this one there, the one already here under its Details.' else '' end using errcode = 'unique_violation';
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.purchase_docs_list(p_ff uuid DEFAULT NULL::uuid, p_booking uuid DEFAULT NULL::uuid, p_invoice uuid DEFAULT NULL::uuid, p_all boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id(); v_open boolean := public._purchase_doc_may_open(); v_add boolean := public._purchase_doc_may_add(); v_link boolean := public.zoho_books_can_view(); v_pay boolean := public.bank_match_can();
begin
  if not v_open and not v_add then return jsonb_build_object('may_add', false, 'may_link', false, 'may_pay', false, 'docs', '[]'::jsonb); end if;
  return jsonb_build_object('may_add', v_add, 'may_link', v_link, 'may_pay', v_pay, 'docs', coalesce((with cp as materialized (select c.* from public._purchase_copies(v_t) c where public.feature_on(v_t, 'purchase_once')) select jsonb_agg(x.j order by x.created_at desc) from (select d.created_at, jsonb_build_object(
      'id', d.id, 'same_as', (select coalesce(o.vendor_invoice_no, o.file_name) from cp join public.sales_purchase_docs o on o.id = cp.same_as where cp.doc_id = d.id), 'kind', d.kind, 'sales', sl.j, 'invoice_id', sl.j -> 0 ->> 'id', 'invoice_ref', sl.j -> 0 ->> 'ref',
      'ff_id', d.ff_shipment_id, 'booking_ref', coalesce((select s.ref from public.ff_shipments s where s.id = d.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = d.booking_id)),
      'port_refs', case when d.ff_shipment_id is null and d.booking_id is null then (select string_agg(distinct b.booking_ref, ', ' order by b.booking_ref) from public.kl_port_invoices pi join public.kl_port_invoice_lines pl on pl.port_invoice_id = pi.id
          join public.bookings b on b.id = pl.booking_id where pi.tenant_id = v_t and pi.doc_id = d.id) end, -- 4027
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
end $function$;

CREATE OR REPLACE FUNCTION public.fin_staff_ap(p_mode text, p_from date, p_to date)
 RETURNS TABLE(doc_id text, number text, reference text, vendor text, doc_date date, due_date date, currency text, sub_total numeric, tax_total numeric, total numeric, total_inr numeric, balance numeric, balance_inr numeric, status text, booking_ref text, ff_shipment_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id(); v_zb boolean;
begin
  if p_mode not in ('period', 'open') then raise exception 'Unknown list.' using errcode = 'invalid_parameter_value'; end if;
  perform public.fin_gate(case p_mode when 'period' then array['fin.purchases.view'] else array['fin.payables.view'] end);
  if v_t is null or not public._rks_pay_rules(v_t) then raise exception 'This Finance list is for RKS and Kinetic.' using errcode = 'insufficient_privilege'; end if;
  v_zb := coalesce(public.zoho_books_can_view(), false);
  return query
  select d.zoho_id, d.number, case when v_zb then d.reference else '' end::text, d.party_name, d.doc_date, d.due_date, d.currency,
         d.sub_total, d.tax_total, d.total, round(d.total * coalesce(nullif(d.exchange_rate, 0), 1), 2),
         d.balance, round(d.balance * coalesce(nullif(d.exchange_rate, 0), 1), 2),
         public._fin_staff_zoho_status(d.status, d.balance, d.total, d.due_date),
         case when v_zb and public._zoho_books_counts(d) then s.ref end::text,
         case when v_zb and public._zoho_books_counts(d) then d.ff_shipment_id end
    from public.zoho_books_docs d
    left join public.ff_shipments s on s.id = d.ff_shipment_id and s.tenant_id = v_t
   where d.tenant_id = v_t and d.kind = 'bill' and d.removed_at is null and d.status not in ('void', 'draft')
     and case when p_mode = 'period' then d.doc_date between p_from and p_to else d.balance > 0.005 end
  union all -- 4027: Kinetic, what is owed on vendor and port invoices entered here and not in Zoho, the same rows as the Company report
  select r.doc_id, r.doc_no, ''::text, r.vendor, r.doc_date, r.due_date, coalesce(p.inv_currency, 'INR'), p.inv_taxable, p.inv_gst, p.inv_total, r.total_inr,
         round(r.inr * p.inv_total / nullif(r.total_inr, 0), 2), r.inr, public._fin_staff_zoho_status(null, r.inr, r.total_inr, r.due_date),
         coalesce(s.ref, b.booking_ref, (select string_agg(distinct x.booking_ref, ', ' order by x.booking_ref) from public.kl_port_invoices pi join public.kl_port_invoice_lines pl on pl.port_invoice_id = pi.id
           join public.bookings x on x.id = pl.booking_id where pi.tenant_id = v_t and pi.doc_id = p.id)), p.ff_shipment_id
    from public._rks_payable(v_t) r join public.sales_purchase_docs p on p.id::text = r.doc_id
    left join public.ff_shipments s on s.id = p.ff_shipment_id left join public.bookings b on b.id = p.booking_id
   where p_mode = 'open' and r.src = 'erp' and public.kl_tenant(v_t)
   order by 5 desc nulls last, 2 desc;
end $function$;

insert into public._functions_before (migration, signature, body) values (4027, '(done)', 'select 1');
notify pgrst, 'reload schema';
