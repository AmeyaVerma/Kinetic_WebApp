/* Siddharth, 23 Dec. (1) People who work the Lifecycle invoice steps can upload there (it failed with "violates row-level security"). (2) A sales invoice is Freight (one per
   booking) or Local (many); each one stands on Lifecycle by itself, "Local invoice 2 sent to customer", and is marked sent by the user, never on its own. (3) "+ Others": a sales
   invoice sent, or a purchase received, from or to the line, the customer or someone else; a purchase is one of the booking's purchase invoices. */

create or replace function public.is_invoice_slot(p_slot text) returns boolean language sql immutable as $$ select p_slot in ('LINE_FREIGHT_INV', 'LINE_LOCAL_INV', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV', 'PAYMENT_PROOF') $$;
create policy "lifecycle invoice files insert" on storage.objects for insert to authenticated with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text
  and ((public.is_invoice_slot((storage.foldername(name))[3]) and (select public.can('rb.lifecycle.invoice_steps.use'))) or ((storage.foldername(name))[3] = 'STEP_FILE' and (select public.can('rb.lifecycle.step_files.use')))));

create or replace function public._own_step_file(p_id uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.ff_doc_files f where f.id = p_id and f.tenant_id = public.auth_tenant_id() and f.uploaded_by = auth.uid() and f.kind = 'upload'
    and (public.is_invoice_slot(f.slot) and public.can('rb.lifecycle.invoice_steps.use') or f.slot = 'STEP_FILE' and public.can('rb.lifecycle.step_files.use'))) $$;

/* ---- the type of a sales invoice */
alter table public.invoices add column if not exists bill_type text check (bill_type in ('freight', 'local'));
create or replace function public._invoice_bill_type(p_invoice uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce(i.bill_type, case when exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* 'freight' and l.particulars !~* 'certificate') then 'freight' else 'local' end) from public.invoices i where i.id = p_invoice $$;
create or replace function public._invoice_live_sale(i public.invoices) returns boolean language sql immutable as $$
  select i.type = 'AR' and i.made_in_erp and i.doc_kind in ('Proforma', 'Tax Invoice') and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.ff_shipment_id is not null $$;

create or replace function public.tg_invoice_one_freight() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_ref text;
begin
  if new.bill_type is distinct from 'freight' or not public._invoice_live_sale(new) then return new; end if;
  if old.bill_type is not distinct from new.bill_type and old.ff_shipment_id is not distinct from new.ff_shipment_id and public._invoice_live_sale(old) then return new; end if;
  select coalesce(i.erp_ref, i.invoice_no) into v_ref from public.invoices i where i.ff_shipment_id = new.ff_shipment_id and i.id <> new.id and public._invoice_live_sale(i) and public._invoice_bill_type(i.id) = 'freight' limit 1;
  if v_ref is not null then raise exception 'This booking already has its freight invoice (%). Only one is allowed: choose Local for this one.', v_ref using errcode = 'restrict_violation'; end if;
  return new;
end $$;
create trigger ab_invoice_one_freight before update of bill_type, ff_shipment_id, deleted_at, cancelled_at, status on public.invoices for each row execute function public.tg_invoice_one_freight();

/* ---- one row per invoice on Lifecycle */
create table public.ff_invoice_steps (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  side text not null check (side in ('sales', 'purchase')), kind text not null check (kind in ('freight', 'local', 'other')), no int, party text not null default 'customer' check (party in ('customer', 'line', 'other')), party_name text, title text,
  invoice_id uuid unique references public.invoices(id) on delete cascade, doc_id uuid references public.sales_purchase_docs(id) on delete cascade, file_id uuid references public.ff_doc_files(id) on delete set null,
  sent_on date, sent_by uuid, sent_by_name text, sent_at timestamptz, via_tick uuid, created_by uuid, created_by_name text, created_at timestamptz not null default now(), removed_at timestamptz);
create index ff_invoice_steps_ff on public.ff_invoice_steps (ff_shipment_id);
create unique index ff_invoice_steps_local_no on public.ff_invoice_steps (ff_shipment_id, no) where side = 'sales' and kind = 'local' and removed_at is null;
alter table public.ff_invoice_steps enable row level security;
revoke all on public.ff_invoice_steps from public, anon, authenticated;

create or replace function public._ff_next_local(p_ff uuid) returns int language sql stable security definer set search_path to 'public' as $$
  select coalesce(max(no), 0) + 1 from public.ff_invoice_steps where ff_shipment_id = p_ff and side = 'sales' and kind = 'local' and removed_at is null $$;

create or replace function public._ff_invoice_rows_sync(p_ff uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare r record; x public.ff_invoice_steps%rowtype; v_kind text;
begin
  if p_ff is null then return; end if;
  perform 1 from public.ff_shipments where id = p_ff for update;
  update public.ff_invoice_steps e set removed_at = now(), no = null where e.invoice_id is not null and e.removed_at is null and e.ff_shipment_id = p_ff
     and not exists (select 1 from public.invoices i where i.id = e.invoice_id and i.ff_shipment_id = p_ff and public._invoice_live_sale(i));
  for r in select i.id, i.tenant_id, i.created_by from public.invoices i where i.ff_shipment_id = p_ff and public._invoice_live_sale(i) and (i.saved_at is not null or i.locked_at is not null) order by i.created_at, i.id loop
    v_kind := public._invoice_bill_type(r.id);
    select * into x from public.ff_invoice_steps where invoice_id = r.id;
    if not found then
      insert into public.ff_invoice_steps (tenant_id, ff_shipment_id, side, kind, no, invoice_id, created_by_name) values (r.tenant_id, p_ff, 'sales', v_kind, case when v_kind = 'local' then public._ff_next_local(p_ff) end, r.id, r.created_by);
    elsif x.removed_at is not null or x.kind <> v_kind or x.ff_shipment_id <> p_ff then
      update public.ff_invoice_steps set ff_shipment_id = p_ff, kind = v_kind, no = case when v_kind = 'local' then public._ff_next_local(p_ff) end, removed_at = null where id = x.id;
    end if;
  end loop;
end $$;
create or replace function public.tg_invoice_rows_sync() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if old.ff_shipment_id is distinct from new.ff_shipment_id then perform public._ff_invoice_rows_sync(old.ff_shipment_id); end if;
  perform public._ff_invoice_rows_sync(new.ff_shipment_id);
  return null;
end $$;
create trigger zz_invoice_rows_sync after update of saved_at, bill_type, deleted_at, cancelled_at, status, locked_at, ff_shipment_id, doc_kind on public.invoices for each row execute function public.tg_invoice_rows_sync();

/* A sales invoice can go to the customer once it is approved (or is a Tax Invoice); one uploaded here was made outside. */
create or replace function public._ff_invoice_row_ready(e public.ff_invoice_steps) returns boolean language sql stable security definer set search_path to 'public' as $$
  select e.invoice_id is null or exists (select 1 from public.invoices i where i.id = e.invoice_id and (i.locked_at is not null or public._purchase_doc_ready(i.id))) $$;
create or replace function public._cust_step_kind(p_code text) returns text language sql immutable as $$
  select case when p_code in ('imp_cust_freight_inv', 'exp_freight_invoice') then 'freight' when p_code in ('imp_cust_local_inv', 'exp_local_invoice') then 'local' end $$;
create or replace function public._ff_invoice_sendable(p_ff uuid, p_code text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.ff_invoice_steps e where e.ff_shipment_id = p_ff and e.side = 'sales' and e.kind = public._cust_step_kind(p_code) and e.removed_at is null and public._ff_invoice_row_ready(e))
      or exists (select 1 from public.ff_doc_files f where f.ff_shipment_id = p_ff and f.deleted_at is null and f.slot = case public._cust_step_kind(p_code) when 'freight' then 'CUST_FREIGHT_INV' when 'local' then 'CUST_LOCAL_INV' end) $$;

/* ticking the step marks its invoices sent on that date; unticking it takes back only the ones it marked */
create or replace function public.tg_invoice_step_ticked() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_kind text;
begin
  select public._cust_step_kind(st.code) into v_kind from public.lifecycle_steps st where st.id = new.step_id;
  if v_kind is null then return null; end if;
  if tg_op = 'INSERT' then
    if new.skipped or new.unticked_at is not null then return null; end if;
    update public.ff_invoice_steps e set sent_on = new.done_on, sent_by = new.ticked_by, sent_by_name = new.ticked_by_name, sent_at = now(), via_tick = new.id
     where e.ff_shipment_id = new.ff_shipment_id and e.side = 'sales' and e.kind = v_kind and e.removed_at is null and e.sent_on is null and public._ff_invoice_row_ready(e);
  elsif new.unticked_at is not null and old.unticked_at is null then
    update public.ff_invoice_steps set sent_on = null, sent_by = null, sent_by_name = null, sent_at = null, via_tick = null where via_tick = new.id;
  end if;
  return null;
end $$;
create trigger zz_invoice_step_ticked after insert or update of unticked_at on public.ff_lifecycle_ticks for each row execute function public.tg_invoice_step_ticked();

create or replace function public._ff_invoice_may(p_ff uuid) returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not (public.acc_gate('rb.lifecycle.use', false) and public.acc_gate('rb.lifecycle.invoice_steps.use', false)) then raise exception 'Invoice steps are kept by Accounts. Ask Sudarshan or an Admin.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if public.ff_booking_locked(p_ff) and not public.is_admin() then raise exception 'This booking is closed. Only an Admin can change it.' using errcode = 'restrict_violation'; end if;
end $$;

create or replace function public.ff_invoice_step_mark(p_id uuid, p_on date) returns void language plpgsql security definer set search_path to 'public' as $$
declare e public.ff_invoice_steps%rowtype; st public.lifecycle_steps%rowtype; v_me text; v_tick uuid;
begin
  select * into e from public.ff_invoice_steps where id = p_id and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That invoice is not on this booking any more.' using errcode = 'no_data_found'; end if;
  perform public._ff_invoice_may(e.ff_shipment_id);
  if e.side = 'purchase' then raise exception 'A purchase invoice is received when it is added.' using errcode = 'restrict_violation'; end if;
  if e.kind <> 'other' then select * into st from public.ff_steps_raw(e.ff_shipment_id) x where public._cust_step_kind(x.code) = e.kind limit 1; end if;
  if st.id is not null then select id into v_tick from public.ff_lifecycle_ticks where ff_shipment_id = e.ff_shipment_id and step_id = st.id and unticked_at is null; end if;
  if p_on is null then
    update public.ff_invoice_steps set via_tick = null where ff_shipment_id = e.ff_shipment_id and via_tick = v_tick;
    update public.ff_invoice_steps set sent_on = null, sent_by = null, sent_by_name = null, sent_at = null, via_tick = null where id = e.id;
    if v_tick is not null then
      select name into v_me from public.profiles where id = auth.uid();
      update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by = auth.uid(), unticked_by_name = coalesce(v_me, 'Staff'), untick_reason = 'One of its invoices is marked not sent' where id = v_tick;
      perform public.ff_recompute_lifecycle(e.ff_shipment_id);
    end if;
    return;
  end if;
  if p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date sent cannot be in the future.' using errcode = 'check_violation'; end if;
  if not public._ff_invoice_row_ready(e) then raise exception 'This invoice is not approved yet, so it cannot be marked sent.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_invoice_steps set sent_on = p_on, sent_by = auth.uid(), sent_by_name = coalesce(v_me, 'Staff'), sent_at = now(), via_tick = null where id = e.id;
  -- the step itself is done once every invoice under it is sent
  if st.id is not null and v_tick is null and not exists (select 1 from public.ff_invoice_steps x where x.ff_shipment_id = e.ff_shipment_id and x.side = 'sales' and x.kind = e.kind and x.removed_at is null and x.sent_on is null) then
    perform public.tick_ff_step(e.ff_shipment_id, st.id, p_on, 'Invoices marked sent');
  end if;
end $$;

/* + Others. p: ff, side, kind (local or other), no, party, party_name, title, on, path, file_name, size, type, vendor_no */
create or replace function public.ff_invoice_step_add(p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_ff uuid := (p ->> 'ff')::uuid; s public.ff_shipments%rowtype; v_side text := p ->> 'side'; v_kind text := case when p ->> 'side' = 'sales' and p ->> 'kind' = 'local' then 'local' else 'other' end; v_party text := coalesce(nullif(p ->> 'party', ''), 'customer');
  v_name text := nullif(left(trim(coalesce(p ->> 'party_name', '')), 200), ''); v_title text := nullif(left(trim(coalesce(p ->> 'title', '')), 120), ''); v_on date := nullif(p ->> 'on', '')::date; v_path text := nullif(p ->> 'path', '');
  v_no int; v_me text; v_id uuid; v_doc uuid; v_file uuid; v_ver int; v_ext text; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform public._ff_invoice_may(v_ff);
  select * into s from public.ff_shipments where id = v_ff;
  if v_side not in ('sales', 'purchase') or v_party not in ('customer', 'line', 'other') then raise exception 'Choose purchase or sales, and the line, the customer or other.' using errcode = 'restrict_violation'; end if;
  if v_party = 'other' and v_name is null then raise exception 'Type the name.' using errcode = 'restrict_violation'; end if;
  if v_on > v_today then raise exception 'The date cannot be in the future.' using errcode = 'check_violation'; end if;
  if v_kind = 'local' then
    v_no := coalesce(nullif(p ->> 'no', '')::int, public._ff_next_local(v_ff));
    if v_no < 1 or v_no > 99 then raise exception 'Choose which local invoice it is.' using errcode = 'restrict_violation'; end if;
    if exists (select 1 from public.ff_invoice_steps where ff_shipment_id = v_ff and side = 'sales' and kind = 'local' and no = v_no and removed_at is null) then raise exception 'Local invoice % is already on this booking.', v_no using errcode = 'restrict_violation'; end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if v_side = 'purchase' then
    if v_path is null then raise exception 'Choose the invoice file.' using errcode = 'restrict_violation'; end if;
    v_doc := public.purchase_doc_add(null, v_ff, null, v_path, p ->> 'file_name', coalesce(v_name, case v_party when 'line' then s.line_name else s.customer_name end), p ->> 'vendor_no');
  elsif v_path is not null then
    if v_path not like s.tenant_id::text || '/' || v_ff::text || '/STEP_FILE/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = v_path) then raise exception 'The file did not arrive. Upload it again.' using errcode = 'restrict_violation'; end if;
    if coalesce(p ->> 'type', '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only a PDF, JPG or PNG can be uploaded.' using errcode = 'check_violation'; end if;
    select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = v_ff and slot = 'STEP_FILE';
    v_ext := lower(substring(coalesce(p ->> 'file_name', '') from '\.([A-Za-z0-9]{1,5})$'));
    perform set_config('app.key_change', '1', true);
    insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name, payload)
    values (s.tenant_id, v_ff, 'STEP_FILE', v_ver, 'upload', 'Uploaded', regexp_replace(s.ref, '[^A-Za-z0-9]+', '-', 'g') || '_sales_invoice_' || v_ver || coalesce('.' || v_ext, ''), p ->> 'type', nullif(p ->> 'size', '')::bigint, v_path, auth.uid(), coalesce(v_me, 'Staff'),
            jsonb_build_object('step_code', 'invoice_other', 'original_name', p ->> 'file_name')) returning id into v_file;
    perform set_config('app.key_change', '', true);
  end if;
  insert into public.ff_invoice_steps (tenant_id, ff_shipment_id, side, kind, no, party, party_name, title, doc_id, file_id, sent_on, sent_by, sent_by_name, sent_at, created_by, created_by_name)
  values (s.tenant_id, v_ff, v_side, v_kind, v_no, v_party, v_name, v_title, v_doc, v_file, case when v_side = 'purchase' then coalesce(v_on, v_today) end, case when v_side = 'purchase' then auth.uid() end, case when v_side = 'purchase' then coalesce(v_me, 'Staff') end,
          case when v_side = 'purchase' then now() end, auth.uid(), coalesce(v_me, 'Staff')) returning id into v_id;
  if v_side = 'sales' and v_on is not null then perform public.ff_invoice_step_mark(v_id, v_on); end if;
  return v_id;
end $$;

create or replace function public.ff_invoice_step_remove(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare e public.ff_invoice_steps%rowtype; v_me text;
begin
  select * into e from public.ff_invoice_steps where id = p_id and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That is not on this booking any more.' using errcode = 'no_data_found'; end if;
  perform public._ff_invoice_may(e.ff_shipment_id);
  if e.invoice_id is not null then raise exception 'It was made in Invoicing. Delete the invoice there.' using errcode = 'restrict_violation'; end if;
  if e.created_by is distinct from auth.uid() and not public.is_admin() then raise exception 'Only the person who added it or an Admin can remove it.' using errcode = 'insufficient_privilege'; end if;
  if e.doc_id is not null and exists (select 1 from public.sales_purchase_docs where id = e.doc_id and removed_at is null) then perform public.purchase_doc_remove(e.doc_id); end if;
  if e.file_id is not null then
    select name into v_me from public.profiles where id = auth.uid();
    perform set_config('app.key_change', '1', true);
    update public.ff_doc_files set deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = coalesce(v_me, 'Staff'), delete_reason = 'Removed from the lifecycle step' where id = e.file_id and deleted_at is null;
    perform set_config('app.key_change', '', true);
  end if;
  update public.ff_invoice_steps set removed_at = now(), no = null where id = e.id;
end $$;

create or replace function public.ff_invoice_steps_list(p_ff uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_do boolean; v_open boolean := public._purchase_doc_may_open();
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or not public.acc_gate('rb.lifecycle.view', false) or not public.acc_gate('rb.lifecycle.invoice_steps.view', public.auth_role() = 'admin') then return null; end if;
  v_do := public.acc_gate('rb.lifecycle.use', false) and public.acc_gate('rb.lifecycle.invoice_steps.use', false) and (not public.ff_booking_locked(p_ff) or public.is_admin());
  return jsonb_build_object('may', v_do, 'may_buy', v_do and public._purchase_doc_may_add(), 'line', s.line_name, 'customer', s.customer_name, 'next_local', public._ff_next_local(p_ff), 'rows', coalesce((select jsonb_agg(x.j order by x.o, x.no nulls last, x.at) from (
    select case e.side when 'sales' then case e.kind when 'freight' then 1 when 'local' then 2 else 3 end else 4 end o, e.no, e.created_at at, jsonb_build_object('id', e.id, 'side', e.side, 'kind', e.kind, 'no', e.no, 'party', e.party,
        'who', coalesce(e.party_name, case e.party when 'line' then coalesce(s.line_name, 'the line') when 'customer' then 'customer' end), 'title', e.title, 'on', e.sent_on, 'by', e.sent_by_name, 'ready', public._ff_invoice_row_ready(e),
        'invoice', (select jsonb_build_object('id', i.id, 'ref', coalesce(i.erp_ref, i.invoice_no), 'doc', i.doc_kind, 'approved', public._ff_invoice_row_ready(e)) from public.invoices i where i.id = e.invoice_id),
        'file', coalesce((select jsonb_build_object('path', f.storage_path, 'name', coalesce(f.payload ->> 'original_name', f.file_name)) from public.ff_doc_files f where f.id = e.file_id and f.deleted_at is null),
                         (select jsonb_build_object('path', case when v_open or d.uploaded_by = auth.uid() then d.path end, 'name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end) from public.sales_purchase_docs d where d.id = e.doc_id)),
        'may_remove', v_do and e.invoice_id is null and (e.created_by = auth.uid() or public.is_admin())) j
      from public.ff_invoice_steps e where e.ff_shipment_id = p_ff and e.removed_at is null and (e.doc_id is null or exists (select 1 from public.sales_purchase_docs d where d.id = e.doc_id and d.removed_at is null))
    union all -- an "other vendor" purchase added on Invoicing stands here too
    select 4, null, d.created_at, jsonb_build_object('id', 'doc:' || d.id, 'side', 'purchase', 'kind', 'other', 'party', 'other', 'who', coalesce(case when v_open or d.uploaded_by = auth.uid() then d.vendor end, 'a vendor'), 'on', (d.created_at at time zone 'Asia/Kolkata')::date, 'by', d.uploaded_by_name, 'ready', true,
        'file', jsonb_build_object('path', case when v_open or d.uploaded_by = auth.uid() then d.path end, 'name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end), 'may_remove', false)
      from public.sales_purchase_docs d where d.ff_shipment_id = p_ff and d.kind = 'other' and d.removed_at is null and d.confirmed_at is not null and not exists (select 1 from public.ff_invoice_steps e where e.doc_id = d.id)) x), '[]'::jsonb));
end $$;

/* ---- changes inside functions that stand already */
create or replace function public.tg_line_freight_once() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.slot in ('LINE_FREIGHT_INV', 'CUST_FREIGHT_INV') and new.deleted_at is null and coalesce(new.status, '') <> 'Superseded' and (tg_op = 'INSERT' or old.deleted_at is not null)
     and exists (select 1 from public.ff_doc_files f where f.ff_shipment_id = new.ff_shipment_id and f.slot = new.slot and f.deleted_at is null and coalesce(f.status, '') <> 'Superseded' and f.id <> new.id) then
    raise exception 'This booking already has its % freight invoice. Only one is allowed: remove it first to upload another.', case new.slot when 'LINE_FREIGHT_INV' then 'line' else 'customer' end using errcode = 'restrict_violation';
  end if;
  return new;
end $$;

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'swap % : %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.swap('public.save_invoice(jsonb)', '    saved_at = clock_timestamp(),', '    saved_at = clock_timestamp(),
    bill_type = case when v_ff is null or v_kind not in (''Proforma'', ''Tax Invoice'') then null when p ->> ''bill_type'' in (''freight'', ''local'') then p ->> ''bill_type'' else bill_type end,');
select pg_temp.swap('public.tick_ff_step(uuid,uuid,date,text)', 'if st.name ilike ''%invoice raised%'' and not v_inv then', 'if st.name ilike ''%invoice raised%'' and not v_inv and not public._ff_invoice_sendable(p_ff, st.code) then');
select pg_temp.swap('public.tick_ff_step(uuid,uuid,date,text)', 'No invoice has been issued for this booking yet. Issue the invoice first, then tick this step.', 'There is no approved invoice of this type on the booking yet. Make it in Invoicing and get it approved, or upload it here, then tick this step.');
select pg_temp.swap('public.ff_invoice_step_sync(uuid)', '  if v_fr is not null then perform public.ff_auto_tick(', '  if false and v_fr is not null then perform public.ff_auto_tick('); -- 2960: marked sent by the user only
select pg_temp.swap('public.ff_invoice_step_sync(uuid)', '  if v_lo is not null then perform public.ff_auto_tick(', '  if false and v_lo is not null then perform public.ff_auto_tick(');
select pg_temp.swap('public.add_ff_doc_file(uuid,text,text,text,bigint,text)', 'if not public.acc_gate(''rb.documents.upload.use'', false) then', 'if not (public.acc_gate(''rb.documents.upload.use'', false) or public.is_invoice_slot(p_slot) and public.acc_gate(''rb.lifecycle.invoice_steps.use'', false)) then');
select pg_temp.swap('public.add_ff_doc_file(uuid,text,text,text,bigint,text)', '  insert into public.ff_doc_files (', '  if public.is_invoice_slot(p_slot) then perform set_config(''app.key_change'', ''1'', true); end if;
  insert into public.ff_doc_files (');
select pg_temp.swap('public.add_ff_doc_file(uuid,text,text,text,bigint,text)', '  if p_slot = ''MSDS'' then', '  if public.is_invoice_slot(p_slot) then perform set_config(''app.key_change'', '''', true); end if;
  if p_slot = ''MSDS'' then');
select pg_temp.swap('public.add_ff_step_file(uuid,text,text,text,bigint,text)', 'if not public.acc_gate(''rb.documents.upload.use'', false) then', 'if not public.acc_gate_any(array[''rb.documents.upload.use'', ''rb.lifecycle.step_files.use''], false) then');
select pg_temp.swap('public.add_ff_step_file(uuid,text,text,text,bigint,text)', '  insert into public.ff_doc_files (', '  perform set_config(''app.key_change'', ''1'', true);
  insert into public.ff_doc_files (');
select pg_temp.swap('public.add_ff_step_file(uuid,text,text,text,bigint,text)', '  return v_ver;', '  perform set_config(''app.key_change'', '''', true);
  return v_ver;');
select pg_temp.swap('public.delete_ff_doc_file(uuid,text)', 'if not (public.acc_gate(''rb.documents.upload.use'',', 'if not (public._own_step_file(p_id) or public.acc_gate(''rb.documents.upload.use'',');
select pg_temp.swap('public.delete_ff_doc_file(uuid,text)', '  select name into v_me from public.profiles where id = auth.uid();', '  if public._own_step_file(p_id) then perform set_config(''app.key_change'', ''1'', true); end if;
  select name into v_me from public.profiles where id = auth.uid();');

revoke all on function public._own_step_file(uuid), public._invoice_bill_type(uuid), public.tg_invoice_one_freight(), public._ff_next_local(uuid), public._ff_invoice_rows_sync(uuid), public.tg_invoice_rows_sync(), public._ff_invoice_row_ready(public.ff_invoice_steps),
  public._ff_invoice_sendable(uuid, text), public.tg_invoice_step_ticked(), public._ff_invoice_may(uuid) from public, anon, authenticated;
revoke all on function public.ff_invoice_step_mark(uuid, date), public.ff_invoice_step_add(jsonb), public.ff_invoice_step_remove(uuid), public.ff_invoice_steps_list(uuid) from public, anon;
grant execute on function public.ff_invoice_step_mark(uuid, date), public.ff_invoice_step_add(jsonb), public.ff_invoice_step_remove(uuid), public.ff_invoice_steps_list(uuid) to authenticated;

/* invoices made so far take their place; the ones already ticked as raised (tax invoices, or ticked by a person) count as sent on that date */
do $b$ declare r record; begin
  for r in select distinct ff_shipment_id f from public.invoices i where public._invoice_live_sale(i) loop perform public._ff_invoice_rows_sync(r.f); end loop;
  update public.ff_invoice_steps e set sent_on = t.done_on, sent_by = t.ticked_by, sent_by_name = t.ticked_by_name, sent_at = t.ticked_at, via_tick = t.id
    from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id, public.invoices i
   where t.ff_shipment_id = e.ff_shipment_id and t.unticked_at is null and not t.skipped and public._cust_step_kind(st.code) = e.kind and i.id = e.invoice_id and (i.locked_at is not null or t.ticked_by_name <> 'Invoicing' and i.created_at < t.ticked_at);
end $b$;

do $t$
declare sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; dj uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd'; t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; f uuid; inv jsonb; i1 uuid; i2 uuid; i3 uuid; e text; j jsonb; x jsonb; a uuid; b uuid; n int; u uuid; st uuid; base text; lst jsonb; ap uuid;
begin
  begin
    update public.profiles set active_tenant_id = t where id in (sud, dj, '2aee237f-6dc4-4a4a-8fc6-4d77839cd579', '75e73303-a118-4169-a636-e74549d5e03e', '594349ec-eea9-40e1-82c9-3cf75ec36ac2');
    select s.id into f from public.ff_shipments s where s.tenant_id = t and s.booking_type = 'Import' and s.mode = 'Sea FCL' and s.deleted_at is null and not coalesce(s.is_test, false) and s.closed_at is null and not coalesce(s.on_hold, false) and not coalesce(s.lc_closed, false) and s.parent_id is null
      and not exists (select 1 from public.invoices i where i.ff_shipment_id = s.id) order by s.ref limit 1;
    base := t || '/' || f || '/';
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    -- the upload that failed
    perform set_config('role', 'authenticated', true);
    insert into storage.objects (bucket_id, name, owner_id) values ('ff-doc-files', base || 'CUST_LOCAL_INV/1798000000000-a.pdf', sud::text), ('ff-doc-files', base || 'STEP_FILE/1798000000001-b.pdf', sud::text), ('ff-doc-files', t || '/purchase-bills/' || f || '/1798000000002-c.pdf', sud::text);
    begin insert into storage.objects (bucket_id, name, owner_id) values ('ff-doc-files', base || 'HBL/1798000000000-a.pdf', sud::text); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like '%row-level security%' then raise exception 'S1 %', e; end if;
    perform public.add_ff_doc_file(f, 'CUST_LOCAL_INV', base || 'CUST_LOCAL_INV/1798000000000-a.pdf', 'a.pdf', 10, 'application/pdf');
    begin perform public.add_ff_doc_file(f, 'HBL', base || 'HBL/1798000000000-a.pdf', 'a.pdf', 10, 'application/pdf'); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'You do not have access%' then raise exception 'S2 %', e; end if;
    perform set_config('role', 'postgres', true);
    perform public.delete_ff_doc_file((select id from public.ff_doc_files where ff_shipment_id = f and slot = 'CUST_LOCAL_INV' and deleted_at is null), 'x');
    if exists (select 1 from public.ff_doc_files where ff_shipment_id = f and slot = 'CUST_LOCAL_INV' and deleted_at is null) then raise exception 'S3'; end if;
    -- types
    inv := jsonb_build_object('doc_type', 'sales', 'ff_shipment_id', f, 'party_id', '3efbe0fe-704d-442a-a165-d265059eb3a4', 'invoice_date', current_date, 'currency', 'INR', 'lines', jsonb_build_array(jsonb_build_object('particulars', 'Test', 'qty', 1, 'rate', 100, 'currency', 'INR', 'gst_rate', 18)));
    i1 := public.save_invoice(inv || '{"bill_type":"freight"}'); i2 := public.save_invoice(inv || '{"bill_type":"local"}'); i3 := public.save_invoice(inv);
    begin perform public.save_invoice(inv || '{"bill_type":"freight"}'); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'This booking already has its freight invoice%' then raise exception 'S4 %', e; end if;
    lst := public.ff_invoice_steps_list(f); j := lst -> 'rows';
    if jsonb_array_length(j) <> 3 or j -> 0 ->> 'kind' <> 'freight' or (j -> 1 ->> 'no')::int <> 1 or (j -> 2 ->> 'no')::int <> 2 or j -> 1 ->> 'on' is not null or not (lst ->> 'may')::boolean or not (lst ->> 'may_buy')::boolean then raise exception 'S5 %', lst; end if;
    a := (j -> 1 ->> 'id')::uuid; b := (j -> 2 ->> 'id')::uuid;
    begin perform public.ff_invoice_step_mark(a, current_date); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'This invoice is not approved%' then raise exception 'S6 %', e; end if;
    select r.id into st from public.ff_steps_raw(f) r where r.code = 'imp_cust_local_inv';
    begin perform public.tick_ff_step(f, st, current_date, 'x'); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'There is no approved invoice%' then raise exception 'S7 %', e; end if;
    foreach u in array array[i2, i3] loop
      perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true); ap := public.rks_invoice_approval_send(u, 'Proforma', null);
      perform set_config('request.jwt.claims', json_build_object('sub', '75e73303-a118-4169-a636-e74549d5e03e', 'role', 'authenticated')::text, true); perform public.rks_invoice_approval_decide(ap, true, null, null);
      perform set_config('request.jwt.claims', json_build_object('sub', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'role', 'authenticated')::text, true); perform public.rks_invoice_approval_decide(ap, true, null, null);
      perform set_config('request.jwt.claims', json_build_object('sub', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579', 'role', 'authenticated')::text, true); perform public.rks_invoice_approval_decide(ap, true, null, null);
    end loop;
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    if exists (select 1 from public.ff_invoice_steps where ff_shipment_id = f and sent_on is not null) or exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = f and step_id = st and unticked_at is null) then raise exception 'S8 marked by itself'; end if;
    perform public.ff_invoice_step_mark(a, current_date);
    if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = f and step_id = st and unticked_at is null) then raise exception 'S9'; end if;
    perform public.ff_invoice_step_mark(b, current_date);
    if not exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = f and step_id = st and unticked_at is null) then raise exception 'S10'; end if;
    perform public.ff_invoice_step_mark(b, null);
    if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = f and step_id = st and unticked_at is null) or (select sent_on from public.ff_invoice_steps where id = a) is null then raise exception 'S11'; end if;
    perform public.tick_ff_step(f, st, current_date, 'x'); if (select sent_on from public.ff_invoice_steps where id = b) is null then raise exception 'S12'; end if;
    -- + Others
    begin perform public.ff_invoice_step_add(jsonb_build_object('ff', f, 'side', 'sales', 'kind', 'local', 'no', 2)); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'Local invoice 2 is already%' then raise exception 'S13 %', e; end if;
    a := public.ff_invoice_step_add(jsonb_build_object('ff', f, 'side', 'sales', 'kind', 'local', 'no', 3, 'path', base || 'STEP_FILE/1798000000001-b.pdf', 'file_name', 'b.pdf', 'size', 10, 'type', 'application/pdf'));
    b := public.ff_invoice_step_add(jsonb_build_object('ff', f, 'side', 'purchase', 'party', 'customer', 'path', t || '/purchase-bills/' || f || '/1798000000002-c.pdf', 'file_name', 'c.pdf'));
    select count(*) into n from jsonb_array_elements(public.purchase_docs_list(f) -> 'docs') d where (d ->> 'confirmed')::boolean and d ->> 'kind' = 'other'; if n <> 1 then raise exception 'S14 %', n; end if;
    j := public.ff_invoice_steps_list(f) -> 'rows'; if jsonb_array_length(j) <> 5 or (j -> 3 ->> 'no')::int <> 3 or j -> 3 ->> 'on' is not null or j -> 4 ->> 'side' <> 'purchase' then raise exception 'S15 %', j; end if;
    perform public.ff_invoice_step_remove(b); if jsonb_array_length(public.purchase_docs_list(f) -> 'docs') <> 0 then raise exception 'S16'; end if;
    -- a changed type moves it; a person without the invoice steps sees nothing
    perform public.save_invoice(inv || jsonb_build_object('id', i1, 'bill_type', 'local')); if (select kind || no from public.ff_invoice_steps where invoice_id = i1) <> 'local4' then raise exception 'S17'; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', dj, 'role', 'authenticated')::text, true);
    if public.ff_invoice_steps_list(f) is not null then raise exception 'S18'; end if;
    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $t$;
