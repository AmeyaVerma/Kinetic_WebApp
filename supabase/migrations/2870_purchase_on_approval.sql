-- 2870 (Siddharth, 23 Dec): once the proforma is approved, the purchase invoice uploaded with it is added to that booking's purchase invoices and
-- then has to be linked to its payment in Zoho. Until the last approval the file belongs to the proforma only. The payment is an outgoing line of
-- the Zoho bank feed, linked through the bank matching rule (SQL 2010), so one payment can never be used twice. Undo: 2870_undo.sql.
alter table public.sales_purchase_docs add column if not exists confirmed_at timestamptz;
alter table public.bank_txn_links add column if not exists purchase_doc_id uuid references public.sales_purchase_docs(id) on delete set null;
create index if not exists bank_txn_links_purchase_doc on public.bank_txn_links (purchase_doc_id) where removed_at is null and purchase_doc_id is not null;

/* May a purchase file on this sales invoice join the booking's purchases? Not while its proforma still needs the approvals. */
create or replace function public._purchase_doc_ready(p_invoice uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select p_invoice is null or not exists (select 1 from public.invoices i cross join lateral public._rks_appr_rules(i.tenant_id) r
    where i.id = p_invoice and i.doc_kind = 'Proforma' and i.locked_at is null and i.created_at >= r.starts_at
      and public._rks_appr_on(i.tenant_id, 'Proforma') and not public._rks_appr_ok(i.id, 'Proforma')) $$;

create or replace function public._purchase_doc_stamp() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if public._purchase_doc_ready(new.invoice_id) then new.confirmed_at := now(); end if;
  return new;
end $$;
drop trigger if exists sales_purchase_docs_stamp on public.sales_purchase_docs;
create trigger sales_purchase_docs_stamp before insert on public.sales_purchase_docs for each row execute function public._purchase_doc_stamp();

/* The last approval adds the proforma's purchase files to the booking's purchases, and tells whoever uploaded them to link the payment. */
create or replace function public.tg_purchase_docs_on_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare u record;
begin
  for u in with d as (update public.sales_purchase_docs set confirmed_at = now() where invoice_id = new.invoice_id and confirmed_at is null and removed_at is null returning uploaded_by, ff_shipment_id)
           select d.uploaded_by, d.ff_shipment_id, count(*) n from d group by 1, 2 loop
    perform public.notify_user(new.tenant_id, u.uploaded_by, 'request_decided', 'Purchase invoice added to ' || coalesce((select ref from public.ff_shipments where id = u.ff_shipment_id), 'the booking'),
      case when u.n > 1 then u.n || ' purchase invoices' else 'It' end || ' came in with ' || coalesce(new.sent_ref, 'the approved proforma') || '. Link the Zoho payment.',
      case when u.ff_shipment_id is null then '/nvocc' else '/freight/' || u.ff_shipment_id || '?tab=invoicing' end);
  end loop;
  return null;
end $$;
drop trigger if exists rks_invoice_approvals_purchase_docs on public.rks_invoice_approvals;
create trigger rks_invoice_approvals_purchase_docs after update of status on public.rks_invoice_approvals for each row
  when (new.status = 'Approved' and old.status is distinct from 'Approved') execute function public.tg_purchase_docs_on_approval();

create or replace function public.purchase_docs_list(p_ff uuid default null, p_booking uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_open boolean := public._purchase_doc_may_open(); v_add boolean := public._purchase_doc_may_add(); v_link boolean := public.zoho_books_can_view(); v_pay boolean := public.bank_match_can();
begin
  if not v_open and not v_add then return jsonb_build_object('may_add', false, 'may_link', false, 'may_pay', false, 'docs', '[]'::jsonb); end if;
  return jsonb_build_object('may_add', v_add, 'may_link', v_link, 'may_pay', v_pay and p_ff is not null, 'docs', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'invoice_id', d.invoice_id, 'invoice_ref', (select coalesce(i.erp_ref, i.invoice_no) from public.invoices i where i.id = d.invoice_id),
      'file_name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end,
      'path', case when v_open or d.uploaded_by = auth.uid() then d.path end,
      'vendor', case when v_open or d.uploaded_by = auth.uid() then d.vendor end, 'vendor_invoice_no', case when v_open or d.uploaded_by = auth.uid() then d.vendor_invoice_no end,
      'by', d.uploaded_by_name, 'at', d.created_at, 'confirmed', d.confirmed_at is not null, 'paid', p.n > 0, 'payments', case when v_pay then p.j else '[]'::jsonb end,
      'may_remove', d.zoho_bill_id is null and p.n = 0 and (public.is_admin() or d.uploaded_by = auth.uid()),
      'zoho', case when d.zoho_bill_id is null then null when v_link then (select jsonb_build_object('id', z.zoho_id, 'number', z.number, 'party', z.party_name, 'status', z.status, 'currency', z.currency, 'total', z.total)
                 from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.zoho_id = d.zoho_bill_id) else jsonb_build_object('id', d.zoho_bill_id) end) order by d.created_at)
    from public.sales_purchase_docs d
    cross join lateral (select count(*) n, coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'date', t.date, 'amount', k.amount, 'payee', t.payee, 'reference', t.reference) order by t.date), '[]'::jsonb) j
        from public.bank_txn_links k join public.zoho_bank_txns t on t.tenant_id = k.tenant_id and t.txn_id = k.txn_id where k.purchase_doc_id = d.id and k.removed_at is null) p
   where d.tenant_id = v_t and d.removed_at is null
     and ((p_ff is not null and d.ff_shipment_id = p_ff) or (p_booking is not null and d.booking_id = p_booking))), '[]'::jsonb));
end $$;

/* Money out in the Zoho bank feed with something left to match: a search, or with nothing typed the vendor's payments and then the newest. */
create or replace function public.purchase_doc_payments(p_doc uuid, p_q text default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); d public.sales_purchase_docs%rowtype; v_s text := trim(coalesce(p_q, '')); v_q text; v_n text; v_v text;
begin
  if not public.bank_match_can() then raise exception 'Only people who can see the bank lines can link payments.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = v_t;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  v_q := '%' || replace(replace(replace(v_s, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_n := case when replace(v_s, ',', '') ~ '^\d+(\.\d+)?$' then replace(v_s, ',', '') end;
  v_v := lower(split_part(coalesce(nullif(trim(d.vendor), ''), (select z.party_name from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.zoho_id = d.zoho_bill_id), ''), ' ', 1));
  return coalesce((select jsonb_agg(x.j) from (
    select jsonb_build_object('id', t.txn_id, 'date', t.date, 'amount', t.amount, 'left', f.l, 'payee', coalesce(nullif(t.payee, ''), t.description), 'reference', t.reference, 'currency', t.currency) j
      from public.zoho_bank_txns t cross join lateral (select public._bank_txn_left(t.tenant_id, t.txn_id) l) f
     where t.tenant_id = v_t and t.direction = 'out' and t.removed_at is null and f.l > 0.005
       and (v_s = '' or t.payee ilike v_q or t.reference ilike v_q or t.description ilike v_q or (v_n is not null and trim(to_char(t.amount, 'FM999999999990.00')) like v_n || '%'))
     order by (length(v_v) > 2 and lower(coalesce(t.payee, '') || ' ' || coalesce(t.description, '')) like '%' || v_v || '%') desc, t.date desc limit 15) x), '[]'::jsonb);
end $$;

create or replace function public.purchase_doc_pay(p_doc uuid, p_txn text, p_amount numeric) returns text
language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype; j jsonb;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if d.confirmed_at is null then raise exception 'It joins the booking''s purchases once the proforma is approved. Link the payment then.' using errcode = 'restrict_violation'; end if;
  if d.ff_shipment_id is null then raise exception 'Payments are linked on freight bookings only.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.zoho_bank_txns where tenant_id = d.tenant_id and txn_id = p_txn and direction <> 'out') then raise exception 'Pick a payment made, not money received.' using errcode = 'restrict_violation'; end if;
  j := public.bank_link_booking(p_txn, d.ff_shipment_id, round(p_amount, 2), case when d.zoho_bill_id is not null then 'zoho' end, d.zoho_bill_id, left('Purchase invoice ' || coalesce(d.vendor_invoice_no, d.file_name), 200));
  update public.bank_txn_links set purchase_doc_id = d.id where id = (j ->> 'link')::uuid;
  return 'Payment linked.';
end $$;

create or replace function public.purchase_doc_remove(p_doc uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_admin() or d.uploaded_by = auth.uid()) then raise exception 'Only the person who uploaded it or an Admin can remove it.' using errcode = 'insufficient_privilege'; end if;
  if d.zoho_bill_id is not null or exists (select 1 from public.bank_txn_links where purchase_doc_id = d.id and removed_at is null) then raise exception 'It is linked to Zoho. Unlink it first.' using errcode = 'restrict_violation'; end if;
  update public.sales_purchase_docs set removed_at = now(), removed_by = auth.uid() where id = d.id;
end $$;

revoke all on function public._purchase_doc_ready(uuid), public._purchase_doc_stamp(), public.tg_purchase_docs_on_approval() from public, anon, authenticated;
revoke all on function public.purchase_doc_payments(uuid, text), public.purchase_doc_pay(uuid, text, numeric) from public, anon;
grant execute on function public.purchase_doc_payments(uuid, text), public.purchase_doc_pay(uuid, text, numeric) to authenticated;
