/* Siddharth, 23 Dec: a booking takes many line local invoices and one line freight invoice; each is a purchase by itself. A sales invoice covers one or
   many purchases and a purchase can be covered by several sales invoices; what is chosen on a proforma counts once it is approved. */
alter table public.sales_purchase_docs add column if not exists kind text not null default 'other' check (kind in ('freight', 'local', 'other'));
alter table public.sales_purchase_docs add column if not exists source_file_id uuid references public.ff_doc_files(id) on delete set null;
create unique index if not exists sales_purchase_docs_source on public.sales_purchase_docs (source_file_id) where source_file_id is not null;

create table if not exists public.sales_purchase_links (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, doc_id uuid not null references public.sales_purchase_docs(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade, confirmed_at timestamptz, created_by uuid, created_by_name text, created_at timestamptz not null default now(), unique (doc_id, invoice_id));
create index if not exists sales_purchase_links_invoice on public.sales_purchase_links (invoice_id);
alter table public.sales_purchase_links enable row level security;
revoke all on public.sales_purchase_links from public, anon, authenticated;
insert into public.sales_purchase_links (tenant_id, doc_id, invoice_id, confirmed_at, created_by, created_by_name, created_at)
select d.tenant_id, d.id, d.invoice_id, d.confirmed_at, d.uploaded_by, d.uploaded_by_name, d.created_at from public.sales_purchase_docs d where d.invoice_id is not null on conflict do nothing;

create or replace function public._purchase_waiting(p_invoice uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.rks_invoice_approvals a where a.invoice_id = p_invoice and a.status = 'Waiting') $$;

create or replace function public._purchase_link(p_doc uuid, p_invoice uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_t uuid;
begin
  select tenant_id into v_t from public.sales_purchase_docs where id = p_doc;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.sales_purchase_links (tenant_id, doc_id, invoice_id, confirmed_at, created_by, created_by_name)
  values (v_t, p_doc, p_invoice, case when public._purchase_doc_ready(p_invoice) then now() end, auth.uid(), coalesce(v_me, 'Staff')) on conflict (doc_id, invoice_id) do nothing;
end $$;

/* One line freight invoice per booking; local ones are free. */
create or replace function public.tg_line_freight_once() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.slot = 'LINE_FREIGHT_INV' and new.deleted_at is null and coalesce(new.status, '') <> 'Superseded' and (tg_op = 'INSERT' or old.deleted_at is not null)
     and exists (select 1 from public.ff_doc_files f where f.ff_shipment_id = new.ff_shipment_id and f.slot = new.slot and f.deleted_at is null and coalesce(f.status, '') <> 'Superseded' and f.id <> new.id) then
    raise exception 'This booking already has its line freight invoice. Only one is allowed: remove it first to upload another.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger ac_line_freight_once before insert or update of deleted_at on public.ff_doc_files for each row execute function public.tg_line_freight_once();

/* A line invoice uploaded on Lifecycle, Documents or Invoicing is a purchase of its booking. */
create or replace function public.tg_line_invoice_purchase() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype;
begin
  if new.slot not in ('LINE_FREIGHT_INV', 'LINE_LOCAL_INV') then return null; end if;
  if tg_op = 'INSERT' then
    if new.deleted_at is null then
      insert into public.sales_purchase_docs (tenant_id, ff_shipment_id, path, file_name, vendor, uploaded_by, uploaded_by_name, kind, source_file_id)
      values (new.tenant_id, new.ff_shipment_id, new.storage_path, left(coalesce(nullif(regexp_replace(regexp_replace(new.storage_path, '^.*/', ''), '^\d{10,}-', ''), ''), new.file_name), 200),
              (select nullif(trim(line_name), '') from public.ff_shipments where id = new.ff_shipment_id), new.uploaded_by, coalesce(new.uploaded_by_name, 'Staff'),
              case new.slot when 'LINE_FREIGHT_INV' then 'freight' else 'local' end, new.id);
    end if;
    return null;
  end if;
  if (new.deleted_at is null) = (old.deleted_at is null) then return null; end if;
  select * into d from public.sales_purchase_docs where source_file_id = new.id;
  if not found then return null; end if;
  if new.deleted_at is null then update public.sales_purchase_docs set removed_at = null, removed_by = null where id = d.id; return null; end if;
  if d.removed_at is not null then return null; end if;
  if d.zoho_bill_id is not null or exists (select 1 from public.bank_txn_links where purchase_doc_id = d.id and removed_at is null) then raise exception 'This line invoice is linked to Zoho. Unlink it on Invoicing first.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.sales_purchase_links l where l.doc_id = d.id and public._purchase_waiting(l.invoice_id)) then raise exception 'This line invoice is with a proforma that is waiting for approval.' using errcode = 'restrict_violation'; end if;
  update public.sales_purchase_docs set removed_at = now(), removed_by = auth.uid() where id = d.id;
  return null;
end $$;
create trigger zz_line_invoice_purchase after insert or update of deleted_at on public.ff_doc_files for each row execute function public.tg_line_invoice_purchase();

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
  if p_invoice is not null then perform public._purchase_link(v_id, p_invoice); end if;
  return v_id;
end $$;

/* The same line invoice, uploaded from Invoicing by someone with the invoice tick; it also shows on its Lifecycle step. */
create or replace function public.line_invoice_add(p_ff uuid, p_kind text, p_path text, p_file_name text, p_size bigint, p_type text, p_vendor text default null, p_vendor_no text default null, p_invoice uuid default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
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
end $$;

create or replace function public.purchase_doc_remove(p_doc uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype; v_me text;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_admin() or d.uploaded_by = auth.uid()) then raise exception 'Only the person who uploaded it or an Admin can remove it.' using errcode = 'insufficient_privilege'; end if;
  if d.zoho_bill_id is not null or exists (select 1 from public.bank_txn_links where purchase_doc_id = d.id and removed_at is null) then raise exception 'It is linked to Zoho. Unlink it first.' using errcode = 'restrict_violation'; end if;
  if d.source_file_id is not null and exists (select 1 from public.sales_purchase_links l where l.doc_id = d.id and public._purchase_waiting(l.invoice_id)) then raise exception 'It is with a proforma that is waiting for approval.' using errcode = 'restrict_violation'; end if;
  update public.sales_purchase_docs set removed_at = now(), removed_by = auth.uid() where id = d.id;
  if d.source_file_id is not null then
    select name into v_me from public.profiles where id = auth.uid();
    perform set_config('app.key_change', '1', true);
    update public.ff_doc_files set deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = coalesce(v_me, 'Staff'), delete_reason = 'Removed from Invoicing' where id = d.source_file_id and deleted_at is null;
    perform set_config('app.key_change', '', true);
  end if;
end $$;

create or replace function public.purchase_docs_for_invoice(p_invoice uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'file_name', d.file_name, 'path', d.path, 'vendor', d.vendor, 'vendor_invoice_no', d.vendor_invoice_no, 'kind', d.kind, 'by', d.uploaded_by_name, 'at', d.created_at) order by d.kind = 'freight' desc, d.created_at), '[]'::jsonb)
    from public.sales_purchase_links l join public.sales_purchase_docs d on d.id = l.doc_id
   where l.invoice_id = p_invoice and d.tenant_id = public.auth_tenant_id() and d.removed_at is null
     and (d.uploaded_by = auth.uid() or public._purchase_doc_may_open()) $$;

create or replace function public.purchase_docs_list(p_ff uuid default null, p_booking uuid default null, p_invoice uuid default null, p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_open boolean := public._purchase_doc_may_open(); v_add boolean := public._purchase_doc_may_add(); v_link boolean := public.zoho_books_can_view(); v_pay boolean := public.bank_match_can();
begin
  if not v_open and not v_add then return jsonb_build_object('may_add', false, 'may_link', false, 'may_pay', false, 'docs', '[]'::jsonb); end if;
  return jsonb_build_object('may_add', v_add, 'may_link', v_link, 'may_pay', v_pay, 'docs', coalesce((select jsonb_agg(x.j order by x.created_at desc) from (select d.created_at, jsonb_build_object(
      'id', d.id, 'kind', d.kind, 'sales', sl.j, 'invoice_id', sl.j -> 0 ->> 'id', 'invoice_ref', sl.j -> 0 ->> 'ref',
      'ff_id', d.ff_shipment_id, 'booking_ref', coalesce((select s.ref from public.ff_shipments s where s.id = d.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = d.booking_id)),
      'file_name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end,
      'path', case when v_open or d.uploaded_by = auth.uid() then d.path end,
      'vendor', case when v_open or d.uploaded_by = auth.uid() then d.vendor end, 'vendor_invoice_no', case when v_open or d.uploaded_by = auth.uid() then d.vendor_invoice_no end,
      'by', d.uploaded_by_name, 'at', d.created_at, 'confirmed', d.confirmed_at is not null, 'paid', p.n > 0, 'payments', case when v_pay then p.j else '[]'::jsonb end,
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
end $$;

/* What can be chosen on a sales invoice: the purchases of its booking, or the ones with no booking when it has none. */
create or replace function public.purchase_pick_list(p_invoice uuid default null, p_ff uuid default null, p_booking uuid default null) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select case when not public._purchase_doc_may_add() then '[]'::jsonb else coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind,
      'name', case when public._purchase_doc_may_open() or d.uploaded_by = auth.uid() then coalesce(d.vendor_invoice_no, d.file_name) else 'Purchase invoice' end,
      'vendor', case when public._purchase_doc_may_open() or d.uploaded_by = auth.uid() then d.vendor end, 'at', d.created_at, 'by', d.uploaded_by_name,
      'on', p_invoice is not null and exists (select 1 from public.sales_purchase_links l where l.doc_id = d.id and l.invoice_id = p_invoice),
      'others', (select coalesce(jsonb_agg(coalesce(i.erp_ref, i.invoice_no) order by l.created_at), '[]'::jsonb) from public.sales_purchase_links l join public.invoices i on i.id = l.invoice_id
                  where l.doc_id = d.id and l.invoice_id is distinct from p_invoice and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')))
      order by d.kind = 'freight' desc, d.kind = 'local' desc, d.created_at), '[]'::jsonb) end
    from public.sales_purchase_docs d
   where d.tenant_id = public.auth_tenant_id() and d.removed_at is null and d.confirmed_at is not null
     and case when p_ff is not null then d.ff_shipment_id = p_ff when p_booking is not null then d.booking_id = p_booking else d.ff_shipment_id is null and d.booking_id is null end $$;

create or replace function public.purchase_pick_set(p_doc uuid, p_invoice uuid, p_on boolean) returns text
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); d public.sales_purchase_docs%rowtype; i public.invoices%rowtype; v_ref text; v_ready boolean;
begin
  if not public._purchase_doc_may_add() then raise exception 'You cannot change purchase invoices.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = v_t and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = v_t and type = 'AR' and deleted_at is null and doc_kind <> 'Credit Note';
  if not found then raise exception 'That sales invoice does not exist.' using errcode = 'no_data_found'; end if;
  v_ref := coalesce(i.erp_ref, i.invoice_no, 'the sales invoice');
  if public._purchase_waiting(i.id) then raise exception '% is waiting for approval. Take it back to change its purchases.', v_ref using errcode = 'restrict_violation'; end if;
  if not p_on then
    if d.confirmed_at is null then raise exception 'It was uploaded with this proforma. Remove it instead.' using errcode = 'restrict_violation'; end if;
    delete from public.sales_purchase_links where doc_id = d.id and invoice_id = i.id;
    return 'Disconnected from ' || v_ref || '.';
  end if;
  if d.confirmed_at is null then raise exception 'It waits with its own proforma. Choose it once that is approved.' using errcode = 'restrict_violation'; end if;
  if (d.ff_shipment_id is not null and d.ff_shipment_id is distinct from i.ff_shipment_id) or (d.booking_id is not null and d.booking_id is distinct from i.booking_id) then raise exception 'That sales invoice is on another booking.' using errcode = 'restrict_violation'; end if;
  perform public._purchase_link(d.id, i.id);
  if d.ff_shipment_id is null and d.booking_id is null then update public.sales_purchase_docs set ff_shipment_id = i.ff_shipment_id, booking_id = case when i.ff_shipment_id is null then i.booking_id end where id = d.id; end if;
  v_ready := public._purchase_doc_ready(i.id);
  return case when v_ready then 'Connected to ' || v_ref || '.' else 'Chosen for ' || v_ref || '. It is linked once that is approved.' end;
end $$;

create or replace function public.purchase_doc_connect(p_doc uuid, p_invoice uuid) returns text
language plpgsql security definer set search_path to 'public' as $$
declare r record;
begin
  if p_invoice is not null then return public.purchase_pick_set(p_doc, p_invoice, true); end if;
  for r in select l.invoice_id from public.sales_purchase_links l join public.sales_purchase_docs d on d.id = l.doc_id where l.doc_id = p_doc and d.tenant_id = public.auth_tenant_id() loop perform public.purchase_pick_set(p_doc, r.invoice_id, false); end loop;
  return 'Disconnected.';
end $$;

create or replace function public.tg_purchase_docs_on_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare u record;
begin
  update public.sales_purchase_links set confirmed_at = now() where invoice_id = new.invoice_id and confirmed_at is null;
  for u in with d as (update public.sales_purchase_docs x set confirmed_at = now() where x.confirmed_at is null and x.removed_at is null and exists (select 1 from public.sales_purchase_links l where l.doc_id = x.id and l.invoice_id = new.invoice_id) returning x.uploaded_by, x.ff_shipment_id)
           select d.uploaded_by, d.ff_shipment_id, count(*) n from d group by 1, 2 loop
    perform public.notify_user(new.tenant_id, u.uploaded_by, 'request_decided', 'Purchase invoice added to ' || coalesce((select ref from public.ff_shipments where id = u.ff_shipment_id), 'your purchases'),
      case when u.n > 1 then u.n || ' purchase invoices' else 'It' end || ' came in with ' || coalesce(new.sent_ref, 'the approved proforma') || '. Link the Zoho payment.',
      case when u.ff_shipment_id is null then '/accounts?tab=purchases' else '/freight/' || u.ff_shipment_id || '?tab=invoicing' end);
  end loop;
  return null;
end $$;

/* Sales invoices yet to be made: bookings with a purchase no sales invoice covers yet, counted from the day it was uploaded. */
create or replace function public.sales_yet_to_make() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select case when auth.uid() is null or not (public._purchase_doc_may_add() or public._purchase_doc_may_open()) then null else coalesce(jsonb_agg(x.j order by x.since, x.ref), '[]'::jsonb) end from (
    select min(d.created_at) since, s.ref, jsonb_build_object('ff_id', s.id, 'ref', s.ref, 'customer', s.customer_name, 'line', s.line_name, 'freight', count(*) filter (where d.kind = 'freight'), 'local', count(*) filter (where d.kind = 'local'),
             'other', count(*) filter (where d.kind = 'other'), 'since', (min(d.created_at) at time zone 'Asia/Kolkata')::date, 'days', (now() at time zone 'Asia/Kolkata')::date - (min(d.created_at) at time zone 'Asia/Kolkata')::date) j
      from public.sales_purchase_docs d join public.ff_shipments s on s.id = d.ff_shipment_id
     where d.tenant_id = public.auth_tenant_id() and d.removed_at is null and d.confirmed_at is not null and s.deleted_at is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled'
       and not exists (select 1 from public.sales_purchase_links l join public.invoices i on i.id = l.invoice_id where l.doc_id = d.id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void'))
     group by s.id, s.ref, s.customer_name, s.line_name) x $$;

revoke all on function public._purchase_waiting(uuid), public._purchase_link(uuid, uuid), public.tg_line_freight_once(), public.tg_line_invoice_purchase() from public, anon, authenticated;
revoke all on function public.line_invoice_add(uuid, text, text, text, bigint, text, text, text, uuid), public.purchase_pick_list(uuid, uuid, uuid), public.purchase_pick_set(uuid, uuid, boolean), public.sales_yet_to_make() from public, anon;
grant execute on function public.line_invoice_add(uuid, text, text, text, bigint, text, text, text, uuid), public.purchase_pick_list(uuid, uuid, uuid), public.purchase_pick_set(uuid, uuid, boolean), public.sales_yet_to_make() to authenticated;

do $t$
declare capt uuid := '2aee237f-6dc4-4a4a-8fc6-4d77839cd579'; seema uuid := '75e73303-a118-4169-a636-e74549d5e03e'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8';
  t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; f uuid; v_party uuid; i1 uuid; i2 uuid; b text; a uuid; dl1 uuid; dl2 uuid; df uuid; e text; j jsonb; u uuid; n int; inv jsonb; c uuid; bef int;
begin
  begin
    select count(*) into n from public.sales_purchase_docs d where d.invoice_id is not null and not exists (select 1 from public.sales_purchase_links l where l.doc_id = d.id and l.invoice_id = d.invoice_id and l.confirmed_at is not distinct from d.confirmed_at);
    if n <> 0 then raise exception 'L0 %', n; end if;
    update public.profiles set active_tenant_id = t where id in (capt, seema, sid, sud);
    select id, party_id into f, v_party from (select s.id, i.party_id from public.ff_shipments s join public.invoices i on i.ff_shipment_id = s.id where s.tenant_id = t and s.ref = 'RKSF2627000014' and i.party_id is not null limit 1) q;
    b := t || '/purchase-bills/' || f || '/1798000000000-';
    insert into storage.objects (bucket_id, name, owner_id) select 'ff-doc-files', b || x, sud::text from unnest(array['l1.pdf', 'l2.pdf', 'f1.pdf', 'f2.pdf', 'l3.pdf']) x;
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    bef := jsonb_array_length(public.sales_yet_to_make());
    dl1 := public.line_invoice_add(f, 'local', b || 'l1.pdf', 'l1.pdf', 10, 'application/pdf');
    dl2 := public.line_invoice_add(f, 'local', b || 'l2.pdf', 'l2.pdf', 10, 'application/pdf', null, 'MSC/2');
    df := public.line_invoice_add(f, 'freight', b || 'f1.pdf', 'f1.pdf', 10, 'application/pdf');
    begin perform public.line_invoice_add(f, 'freight', b || 'f2.pdf', 'f2.pdf', 10, 'application/pdf'); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'This booking already has its line freight%' then raise exception 'L1 %', e; end if;
    if (select count(*) from public.ff_doc_files where ff_shipment_id = f and slot = 'LINE_LOCAL_INV' and deleted_at is null) <> 2 then raise exception 'L2'; end if;
    select x into j from jsonb_array_elements(public.sales_yet_to_make()) x where x ->> 'ff_id' = f::text;
    if (j ->> 'local')::int <> 2 or (j ->> 'freight')::int <> 1 or (j ->> 'days')::int <> 0 then raise exception 'L3 %', j; end if;
    inv := jsonb_build_object('doc_type', 'sales', 'ff_shipment_id', f, 'party_id', v_party, 'invoice_date', current_date, 'currency', 'INR', 'lines', jsonb_build_array(jsonb_build_object('particulars', 'Test', 'qty', 1, 'rate', 100, 'currency', 'INR', 'gst_rate', 18)));
    i1 := public.save_invoice(inv); i2 := public.save_invoice(inv);
    -- one sales invoice covers freight and two locals; one local is also on a second sales invoice
    e := public.purchase_pick_set(df, i1, true); if e not like 'Chosen for%once that is approved%' then raise exception 'L4 %', e; end if;
    perform public.purchase_pick_set(dl1, i1, true); perform public.purchase_pick_set(dl2, i1, true); perform public.purchase_pick_set(dl2, i2, true);
    if exists (select 1 from jsonb_array_elements(public.sales_yet_to_make()) x where x ->> 'ff_id' = f::text) then raise exception 'L5'; end if;
    select x into j from jsonb_array_elements(public.purchase_docs_list(f) -> 'docs') x where x ->> 'id' = dl2::text;
    if jsonb_array_length(j -> 'sales') <> 2 or (j -> 'sales' -> 0 ->> 'confirmed')::boolean then raise exception 'L6 %', j; end if;
    if jsonb_array_length(public.purchase_docs_for_invoice(i1)) <> 3 then raise exception 'L7'; end if;
    select count(*) into n from jsonb_array_elements(public.purchase_pick_list(i2, f, null)) x where (x ->> 'on')::boolean; if n <> 1 then raise exception 'L8 %', n; end if;
    a := public.rks_invoice_approval_send(i1, 'Proforma', null);
    begin perform public.purchase_pick_set(dl1, i1, false); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like '%waiting for approval%' then raise exception 'L9 %', e; end if;
    begin perform public.purchase_doc_remove(dl1); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like '%waiting for approval%' then raise exception 'L10 %', e; end if;
    foreach u in array array[seema, sid, capt] loop
      perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
      if jsonb_array_length(public.purchase_docs_for_invoice(i1)) <> 3 then raise exception 'L11'; end if;
      perform public.rks_invoice_approval_decide(a, true, null, null);
    end loop;
    if (select count(*) from public.sales_purchase_links where invoice_id = i1 and confirmed_at is not null) <> 3 or (select confirmed_at from public.sales_purchase_links where invoice_id = i2 and doc_id = dl2) is not null then raise exception 'L12'; end if;
    -- payment on a line invoice, then it cannot be removed anywhere until unlinked
    perform public.purchase_doc_pay(df, (select txn_id from public.zoho_bank_txns where tenant_id = t and direction = 'out' and removed_at is null and coalesce(nullif(currency, ''), 'INR') = 'INR' and public._bank_txn_left(tenant_id, txn_id) > 200 order by date desc limit 1), 50);
    begin perform public.delete_ff_doc_file((select source_file_id from public.sales_purchase_docs where id = df), 'x'); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like '%linked to Zoho%' then raise exception 'L13 %', e; end if;
    -- removing on Invoicing removes it on Lifecycle
    perform public.purchase_doc_remove(dl1);
    if (select deleted_at from public.ff_doc_files where id = (select source_file_id from public.sales_purchase_docs where id = dl1)) is null then raise exception 'L14'; end if;
    -- uploaded on Lifecycle by the documents team: a purchase too, and removing it there removes it here
    select user_id into c from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = t and p.name like 'Chitra%' limit 1;
    update public.profiles set active_tenant_id = t where id = c;
    perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
    perform public.add_ff_doc_file(f, 'LINE_LOCAL_INV', t || '/' || f || '/LINE_LOCAL_INV/1798000000001-MSC_local_3.pdf', 'MSC local 3.pdf', 10, 'application/pdf');
    select id into dl1 from public.sales_purchase_docs where ff_shipment_id = f and file_name = 'MSC_local_3.pdf' and kind = 'local' and removed_at is null and confirmed_at is not null;
    if dl1 is null then raise exception 'L15'; end if;
    perform public.delete_ff_doc_file((select source_file_id from public.sales_purchase_docs where id = dl1), 'x');
    if (select removed_at from public.sales_purchase_docs where id = dl1) is null then raise exception 'L16'; end if;
    -- old way still works: upload with a proforma waits with it
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    dl1 := public.purchase_doc_add(i2, null, null, b || 'l3.pdf', 'l3.pdf');
    if (select confirmed_at from public.sales_purchase_docs where id = dl1) is not null or jsonb_array_length(public.purchase_docs_for_invoice(i2)) <> 2 then raise exception 'L17'; end if;
    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $t$;
