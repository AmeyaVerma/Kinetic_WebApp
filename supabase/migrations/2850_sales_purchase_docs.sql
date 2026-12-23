-- 2850 (Siddharth, 23 Dec): "need option to upload purchase invoice with every sales invoices, which will come under purchases of that booking
-- and can be later linked to the zoho purchase". A file with its vendor and number, kept with the sales invoice and listed under the booking's
-- purchases. It is no cost by itself: once linked, the Zoho bill carries the amount, so nothing is counted twice. Undo: 2850_undo.sql.
--  Upload: whoever may make invoices. Open the file: Admin, payables viewers, and the person who uploaded it (staff see no buy cost at RKS).
--  Link to a Zoho bill: whoever may link Zoho bills to bookings (zoho_books_can_view: Admins, Sudarshan).

create table if not exists public.sales_purchase_docs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete set null,
  ff_shipment_id uuid references public.ff_shipments(id) on delete cascade,
  booking_id uuid references public.bookings(id) on delete cascade,
  path text not null unique,
  file_name text not null,
  vendor text,
  vendor_invoice_no text,
  uploaded_by uuid not null,
  uploaded_by_name text not null,
  created_at timestamptz not null default now(),
  zoho_bill_id text, linked_by_name text, linked_at timestamptz,
  removed_at timestamptz, removed_by uuid,
  check (num_nonnulls(ff_shipment_id, booking_id) = 1));
create index if not exists sales_purchase_docs_ff on public.sales_purchase_docs (ff_shipment_id) where removed_at is null;
create index if not exists sales_purchase_docs_booking on public.sales_purchase_docs (booking_id) where removed_at is null;
create index if not exists sales_purchase_docs_invoice on public.sales_purchase_docs (invoice_id);
alter table public.sales_purchase_docs enable row level security;
revoke all on public.sales_purchase_docs from public, anon, authenticated;

create or replace function public._purchase_doc_may_add() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and (public.is_admin() or public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use', 'rb.vendor_bills.use'], false)) $$;
create or replace function public._purchase_doc_may_open() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and (public.is_admin() or public.acc_gate('acc.payables.view', false)) $$;

create or replace function public.purchase_docs_list(p_ff uuid default null, p_booking uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_open boolean := public._purchase_doc_may_open(); v_add boolean := public._purchase_doc_may_add(); v_link boolean := public.zoho_books_can_view();
begin
  if not v_open and not v_add then return jsonb_build_object('may_add', false, 'may_link', false, 'docs', '[]'::jsonb); end if;
  return jsonb_build_object('may_add', v_add, 'may_link', v_link, 'docs', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'invoice_id', d.invoice_id, 'invoice_ref', (select coalesce(i.erp_ref, i.invoice_no) from public.invoices i where i.id = d.invoice_id),
      'file_name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end,
      'path', case when v_open or d.uploaded_by = auth.uid() then d.path end,
      'vendor', case when v_open or d.uploaded_by = auth.uid() then d.vendor end, 'vendor_invoice_no', case when v_open or d.uploaded_by = auth.uid() then d.vendor_invoice_no end,
      'by', d.uploaded_by_name, 'at', d.created_at, 'may_remove', d.zoho_bill_id is null and (public.is_admin() or d.uploaded_by = auth.uid()),
      'zoho', case when d.zoho_bill_id is null then null when v_link then (select jsonb_build_object('id', z.zoho_id, 'number', z.number, 'party', z.party_name, 'status', z.status, 'currency', z.currency, 'total', z.total)
                 from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.zoho_id = d.zoho_bill_id) else jsonb_build_object('id', d.zoho_bill_id) end) order by d.created_at)
    from public.sales_purchase_docs d where d.tenant_id = v_t and d.removed_at is null
     and ((p_ff is not null and d.ff_shipment_id = p_ff) or (p_booking is not null and d.booking_id = p_booking))), '[]'::jsonb));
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
  elsif v_bk is null or not exists (select 1 from public.bookings where id = v_bk and tenant_id = v_t) then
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

create or replace function public.purchase_doc_remove(p_doc uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_admin() or d.uploaded_by = auth.uid()) then raise exception 'Only the person who uploaded it or an Admin can remove it.' using errcode = 'insufficient_privilege'; end if;
  if d.zoho_bill_id is not null then raise exception 'It is linked to a Zoho bill. Unlink it first.' using errcode = 'restrict_violation'; end if;
  update public.sales_purchase_docs set removed_at = now(), removed_by = auth.uid() where id = d.id;
end $$;

/* Zoho bills to link to: a search, or with nothing typed this booking's bills and then the newest. */
create or replace function public.purchase_doc_zoho_bills(p_doc uuid, p_q text default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); d public.sales_purchase_docs%rowtype; v_q text := '%' || replace(replace(replace(trim(coalesce(p_q, '')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if not public.zoho_books_can_view() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = v_t;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  return coalesce((select jsonb_agg(x.j) from (
    select jsonb_build_object('id', z.zoho_id, 'number', z.number, 'party', z.party_name, 'date', z.doc_date, 'status', z.status, 'currency', z.currency, 'total', z.total,
             'booking', (select s.ref from public.ff_shipments s where s.id = z.ff_shipment_id)) j
      from public.zoho_books_docs z where z.tenant_id = v_t and z.kind = 'bill' and z.removed_at is null
       and (trim(coalesce(p_q, '')) = '' or z.number ilike v_q or z.party_name ilike v_q or z.reference ilike v_q)
     order by (z.ff_shipment_id is not null and z.ff_shipment_id = d.ff_shipment_id) desc, (d.vendor_invoice_no is not null and z.number ilike d.vendor_invoice_no) desc, z.doc_date desc nulls last limit 15) x), '[]'::jsonb);
end $$;

/* Link to a Zoho bill (null = unlink). A bill with no booking yet is linked to this booking too; one on another booking stays there. */
create or replace function public.purchase_doc_link(p_doc uuid, p_zoho_id text) returns text
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); d public.sales_purchase_docs%rowtype; z public.zoho_books_docs%rowtype; v_me text; v_other text;
begin
  if not public.zoho_books_can_view() then raise exception 'You cannot link Zoho bills.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.sales_purchase_docs where id = p_doc and tenant_id = v_t and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_zoho_id is null then
    update public.sales_purchase_docs set zoho_bill_id = null, linked_by_name = null, linked_at = null where id = d.id;
    return 'Unlinked. The Zoho bill keeps its booking.';
  end if;
  select * into z from public.zoho_books_docs where tenant_id = v_t and kind = 'bill' and zoho_id = p_zoho_id and removed_at is null;
  if not found then raise exception 'That Zoho bill is not in the list.' using errcode = 'no_data_found'; end if;
  update public.sales_purchase_docs set zoho_bill_id = p_zoho_id, linked_by_name = coalesce(v_me, 'user'), linked_at = now() where id = d.id;
  if d.ff_shipment_id is not null and z.ff_shipment_id is null then
    perform public.zoho_books_pick('bill', p_zoho_id, d.ff_shipment_id, false);
  elsif d.ff_shipment_id is not null and z.ff_shipment_id <> d.ff_shipment_id then
    select ref into v_other from public.ff_shipments where id = z.ff_shipment_id;
    return 'Linked. In Zoho by booking, that bill stays on ' || coalesce(v_other, 'another booking') || '.';
  end if;
  return 'Linked to Zoho bill ' || coalesce(z.number, '') || '.';
end $$;

revoke all on function public._purchase_doc_may_add(), public._purchase_doc_may_open() from public, anon;
grant execute on function public._purchase_doc_may_add(), public._purchase_doc_may_open() to authenticated;
revoke all on function public.purchase_docs_list(uuid, uuid), public.purchase_doc_add(uuid, uuid, uuid, text, text, text, text), public.purchase_doc_remove(uuid), public.purchase_doc_zoho_bills(uuid, text), public.purchase_doc_link(uuid, text) from public, anon;
grant execute on function public.purchase_docs_list(uuid, uuid), public.purchase_doc_add(uuid, uuid, uuid, text, text, text, text), public.purchase_doc_remove(uuid), public.purchase_doc_zoho_bills(uuid, text), public.purchase_doc_link(uuid, text) to authenticated;

-- the files: folder <company>/purchase-bills/ in ff-doc-files
create policy "purchase bills insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'purchase-bills' and (select public._purchase_doc_may_add()));
create policy "purchase bills read only money roles" on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'purchase-bills' or owner_id = (select auth.uid())::text or (select public._purchase_doc_may_open()));
