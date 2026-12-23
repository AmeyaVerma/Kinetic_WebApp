/* Siddharth, 23 Dec: the billing steps of 2920 and 2960 on Kinetic's NVOCC bookings too (line freight once and line local many as purchases, a sales invoice is Freight or Local
   and stands on Lifecycle by itself, + Others), and the agent SOA counts the discharge day as day 1, like the rest of the ERP since 2900. No SOA month exists yet. */
alter table public.ff_invoice_steps alter column ff_shipment_id drop not null;
alter table public.ff_invoice_steps add column booking_id uuid references public.bookings(id) on delete cascade, add column file_path text, add column file_name text;
alter table public.ff_invoice_steps add constraint ff_invoice_steps_one_booking check ((ff_shipment_id is null) <> (booking_id is null));
create index ff_invoice_steps_booking on public.ff_invoice_steps (booking_id);
create unique index ff_invoice_steps_local_no_bk on public.ff_invoice_steps (booking_id, no) where side = 'sales' and kind = 'local' and removed_at is null;
create unique index sales_purchase_docs_bk_freight on public.sales_purchase_docs (booking_id) where kind = 'freight' and booking_id is not null and removed_at is null;
create policy "nvocc invoice files insert" on storage.objects for insert to authenticated with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text
  and (storage.foldername(name))[2] = 'nvocc-invoices' and (select public.can('rb.lifecycle.invoice_steps.use')));

create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'swap % : %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;

/* ---- sales invoices */
select pg_temp.swap('public._invoice_live_sale(public.invoices)', 'i.ff_shipment_id is not null', '(i.ff_shipment_id is not null or i.booking_id is not null)');
select pg_temp.swap('public.save_invoice(jsonb)', 'bill_type = case when v_ff is null or', 'bill_type = case when (v_ff is null and v_booking is null) or');
select pg_temp.swap('public.tg_invoice_one_freight()', 'old.ff_shipment_id is not distinct from new.ff_shipment_id and', 'old.ff_shipment_id is not distinct from new.ff_shipment_id and old.booking_id is not distinct from new.booking_id and');
select pg_temp.swap('public.tg_invoice_one_freight()', 'where i.ff_shipment_id = new.ff_shipment_id and', 'where coalesce(i.ff_shipment_id, i.booking_id) = coalesce(new.ff_shipment_id, new.booking_id) and');
create or replace trigger ab_invoice_one_freight before update of bill_type, ff_shipment_id, booking_id, deleted_at, cancelled_at, status on public.invoices for each row execute function public.tg_invoice_one_freight();

create or replace function public._bk_next_local(p_bk uuid) returns int language sql stable security definer set search_path to 'public' as $$
  select coalesce(max(no), 0) + 1 from public.ff_invoice_steps where booking_id = p_bk and side = 'sales' and kind = 'local' and removed_at is null $$;
create or replace function public._bk_invoice_rows_sync(p_bk uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare r record; x public.ff_invoice_steps%rowtype; v_kind text;
begin
  if p_bk is null then return; end if;
  perform 1 from public.bookings where id = p_bk for update;
  update public.ff_invoice_steps e set removed_at = now(), no = null where e.invoice_id is not null and e.removed_at is null and e.booking_id = p_bk
     and not exists (select 1 from public.invoices i where i.id = e.invoice_id and i.booking_id = p_bk and i.ff_shipment_id is null and public._invoice_live_sale(i));
  for r in select i.id, i.tenant_id, i.created_by from public.invoices i where i.booking_id = p_bk and i.ff_shipment_id is null and public._invoice_live_sale(i) and (i.saved_at is not null or i.locked_at is not null) order by i.created_at, i.id loop
    v_kind := public._invoice_bill_type(r.id);
    select * into x from public.ff_invoice_steps where invoice_id = r.id;
    if not found then
      insert into public.ff_invoice_steps (tenant_id, booking_id, side, kind, no, invoice_id, created_by_name) values (r.tenant_id, p_bk, 'sales', v_kind, case when v_kind = 'local' then public._bk_next_local(p_bk) end, r.id, r.created_by);
    elsif x.removed_at is not null or x.kind <> v_kind or x.booking_id is distinct from p_bk then
      update public.ff_invoice_steps set ff_shipment_id = null, booking_id = p_bk, kind = v_kind, no = case when v_kind = 'local' then public._bk_next_local(p_bk) end, removed_at = null where id = x.id;
    end if;
  end loop;
end $$;
select pg_temp.swap('public._ff_invoice_rows_sync(uuid)', 'elsif x.removed_at is not null or x.kind <> v_kind or x.ff_shipment_id <> p_ff then', 'elsif x.removed_at is not null or x.kind <> v_kind or x.ff_shipment_id is distinct from p_ff then');
select pg_temp.swap('public._ff_invoice_rows_sync(uuid)', 'set ff_shipment_id = p_ff, kind = v_kind', 'set ff_shipment_id = p_ff, booking_id = null, kind = v_kind');
create or replace function public.tg_invoice_rows_sync() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if old.ff_shipment_id is distinct from new.ff_shipment_id then perform public._ff_invoice_rows_sync(old.ff_shipment_id); end if;
  if old.booking_id is distinct from new.booking_id then perform public._bk_invoice_rows_sync(old.booking_id); end if;
  if new.ff_shipment_id is not null then perform public._ff_invoice_rows_sync(new.ff_shipment_id); else perform public._bk_invoice_rows_sync(new.booking_id); end if;
  return null;
end $$;
create or replace trigger zz_invoice_rows_sync after update of saved_at, bill_type, deleted_at, cancelled_at, status, locked_at, ff_shipment_id, booking_id, doc_kind on public.invoices for each row execute function public.tg_invoice_rows_sync();

/* ---- Lifecycle of an NVOCC booking: Freight invoice and Local invoice are ticks in booking_milestones */
create or replace function public._kl_inv_kind(p_key text) returns text language sql immutable as $$ select case p_key when 'lc_freight_invoice' then 'freight' when 'lc_local_invoice' then 'local' end $$;
create or replace function public.tg_kl_invoice_ticked() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_kind text := public._kl_inv_kind(new.key); v_was timestamptz;
begin
  if v_kind is null then return null; end if;
  if tg_op = 'UPDATE' then v_was := old.completed_at; end if;
  if new.completed_at is not null and v_was is null then
    update public.ff_invoice_steps e set sent_on = (new.completed_at at time zone 'Asia/Kolkata')::date, sent_by = auth.uid(), sent_by_name = new.completed_by, sent_at = now(), via_tick = new.id
     where e.booking_id = new.booking_id and e.side = 'sales' and e.kind = v_kind and e.removed_at is null and e.sent_on is null and public._ff_invoice_row_ready(e);
  elsif new.completed_at is null and v_was is not null then
    update public.ff_invoice_steps set sent_on = null, sent_by = null, sent_by_name = null, sent_at = null, via_tick = null where via_tick = new.id;
  end if;
  return null;
end $$;
create trigger zz_kl_invoice_ticked after insert or update of completed_at on public.booking_milestones for each row execute function public.tg_kl_invoice_ticked();

create or replace function public._bk_invoice_may(p_bk uuid) returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.acc_gate('rb.lifecycle.invoice_steps.use', false) then raise exception 'Invoice steps are kept by Accounts. Ask Sudarshan or an Admin.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.bookings where id = p_bk and tenant_id = public.auth_tenant_id()) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.is_admin() and exists (select 1 from public.booking_milestones where booking_id = p_bk and key = 'lc_close' and completed_at is not null) then raise exception 'This booking is closed. Only an Admin can change it.' using errcode = 'restrict_violation'; end if;
end $$;

/* the round tick of the two steps: Accounts may tick it without the right to edit the booking */
create or replace function public.kl_invoice_step_tick(p_booking uuid, p_kind text, p_on date) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_key text := case p_kind when 'freight' then 'lc_freight_invoice' when 'local' then 'lc_local_invoice' end; v_me text;
begin
  if v_key is null then raise exception 'Choose freight or local.' using errcode = 'restrict_violation'; end if;
  perform public._bk_invoice_may(p_booking);
  if p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be in the future.' using errcode = 'check_violation'; end if;
  if p_on is not null and exists (select 1 from public.ff_invoice_steps e where e.booking_id = p_booking and e.side = 'sales' and e.kind = p_kind and e.removed_at is null and e.sent_on is null and not public._ff_invoice_row_ready(e)) then
    raise exception 'An invoice of this type is not approved yet. Mark the approved ones sent one by one.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) values (public.auth_tenant_id(), p_booking, v_key, case when p_on is not null then (p_on + time '12:00') at time zone 'Asia/Kolkata' end, case when p_on is not null then coalesce(v_me, 'Staff') end)
  on conflict (booking_id, key) do update set completed_at = excluded.completed_at, completed_by = excluded.completed_by;
end $$;

create or replace function public.ff_invoice_step_mark(p_id uuid, p_on date) returns void language plpgsql security definer set search_path to 'public' as $$
declare e public.ff_invoice_steps%rowtype; st public.lifecycle_steps%rowtype; v_me text; v_tick uuid; v_all boolean;
begin
  select * into e from public.ff_invoice_steps where id = p_id and tenant_id = public.auth_tenant_id() and removed_at is null for update;
  if not found then raise exception 'That invoice is not on this booking any more.' using errcode = 'no_data_found'; end if;
  if e.booking_id is not null then perform public._bk_invoice_may(e.booking_id); else perform public._ff_invoice_may(e.ff_shipment_id); end if;
  if e.side = 'purchase' then raise exception 'A purchase invoice is received when it is added.' using errcode = 'restrict_violation'; end if;
  if e.kind <> 'other' and e.ff_shipment_id is not null then
    select * into st from public.ff_steps_raw(e.ff_shipment_id) x where public._cust_step_kind(x.code) = e.kind limit 1;
    if st.id is not null then select id into v_tick from public.ff_lifecycle_ticks where ff_shipment_id = e.ff_shipment_id and step_id = st.id and unticked_at is null; end if;
  elsif e.kind <> 'other' then
    select id into v_tick from public.booking_milestones where booking_id = e.booking_id and public._kl_inv_kind(key) = e.kind and completed_at is not null;
  end if;
  if p_on is null then
    update public.ff_invoice_steps set via_tick = null where via_tick = v_tick;
    update public.ff_invoice_steps set sent_on = null, sent_by = null, sent_by_name = null, sent_at = null, via_tick = null where id = e.id;
    if v_tick is not null and e.booking_id is not null then perform public.kl_invoice_step_tick(e.booking_id, e.kind, null);
    elsif v_tick is not null then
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
  v_all := e.kind <> 'other' and v_tick is null and not exists (select 1 from public.ff_invoice_steps x where coalesce(x.ff_shipment_id, x.booking_id) = coalesce(e.ff_shipment_id, e.booking_id) and x.side = 'sales' and x.kind = e.kind and x.removed_at is null and x.sent_on is null);
  if v_all and e.booking_id is not null then perform public.kl_invoice_step_tick(e.booking_id, e.kind, p_on);
  elsif v_all and st.id is not null then perform public.tick_ff_step(e.ff_shipment_id, st.id, p_on, 'Invoices marked sent'); end if;
end $$;

/* ---- purchases: line freight (once) and line local on an NVOCC booking */
create or replace function public.kl_line_invoice_add(p_booking uuid, p_kind text, p_path text, p_file_name text, p_vendor text default null, p_vendor_no text default null, p_invoice uuid default null) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_doc uuid; v_line text;
begin
  if p_kind not in ('freight', 'local') then raise exception 'Choose line freight or line local.' using errcode = 'restrict_violation'; end if;
  select shipping_line into v_line from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if p_invoice is not null and not exists (select 1 from public.invoices where id = p_invoice and booking_id = p_booking and type = 'AR' and deleted_at is null) then raise exception 'That sales invoice is not on this booking.' using errcode = 'restrict_violation'; end if;
  if p_invoice is not null and public._purchase_waiting(p_invoice) then raise exception 'That proforma is waiting for approval. Take it back to change its purchases.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'freight' and exists (select 1 from public.sales_purchase_docs where booking_id = p_booking and kind = 'freight' and removed_at is null) then
    raise exception 'This booking already has its line freight invoice. Only one is allowed: remove it first to upload another.' using errcode = 'restrict_violation'; end if;
  v_doc := public.purchase_doc_add(null, null, p_booking, p_path, p_file_name, coalesce(nullif(trim(p_vendor), ''), nullif(trim(v_line), '')), p_vendor_no);
  update public.sales_purchase_docs set kind = p_kind where id = v_doc;
  if p_invoice is not null then perform public._purchase_link(v_doc, p_invoice); end if;
  return v_doc;
end $$;

/* + Others: as in 2960; with "booking" in place of "ff" for an NVOCC booking, where a purchase from the line can be its freight or local invoice (buy_kind) */
create or replace function public.ff_invoice_step_add(p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_ff uuid := nullif(p ->> 'ff', '')::uuid; v_bk uuid := nullif(p ->> 'booking', '')::uuid; v_ten uuid := public.auth_tenant_id(); v_ref text; v_line text; v_cust text; v_side text := p ->> 'side';
  v_kind text := case when p ->> 'side' = 'sales' and p ->> 'kind' = 'local' then 'local' else 'other' end; v_party text := coalesce(nullif(p ->> 'party', ''), 'customer'); v_buy text := nullif(p ->> 'buy_kind', '');
  v_name text := nullif(left(trim(coalesce(p ->> 'party_name', '')), 200), ''); v_title text := nullif(left(trim(coalesce(p ->> 'title', '')), 120), ''); v_on date := nullif(p ->> 'on', '')::date; v_path text := nullif(p ->> 'path', '');
  v_no int; v_me text; v_id uuid; v_doc uuid; v_file uuid; v_ver int; v_ext text; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_from text; v_folder text;
begin
  if (v_ff is null) = (v_bk is null) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if v_bk is not null then
    perform public._bk_invoice_may(v_bk); select booking_ref, shipping_line, booking_party_name into v_ref, v_line, v_cust from public.bookings where id = v_bk;
    v_folder := v_ten::text || '/nvocc-invoices/' || v_bk::text || '/%';
  else
    perform public._ff_invoice_may(v_ff); select ref, line_name, customer_name into v_ref, v_line, v_cust from public.ff_shipments where id = v_ff;
    v_folder := v_ten::text || '/' || v_ff::text || '/STEP_FILE/%';
  end if;
  if v_side not in ('sales', 'purchase') or v_party not in ('customer', 'line', 'other') then raise exception 'Choose purchase or sales, and the line, the customer or other.' using errcode = 'restrict_violation'; end if;
  if v_party = 'other' and v_name is null then raise exception 'Type the name.' using errcode = 'restrict_violation'; end if;
  if v_on > v_today then raise exception 'The date cannot be in the future.' using errcode = 'check_violation'; end if;
  if v_kind = 'local' then
    v_no := coalesce(nullif(p ->> 'no', '')::int, case when v_bk is not null then public._bk_next_local(v_bk) else public._ff_next_local(v_ff) end);
    if v_no < 1 or v_no > 99 then raise exception 'Choose which local invoice it is.' using errcode = 'restrict_violation'; end if;
    if exists (select 1 from public.ff_invoice_steps where coalesce(ff_shipment_id, booking_id) = coalesce(v_ff, v_bk) and side = 'sales' and kind = 'local' and no = v_no and removed_at is null) then raise exception 'Local invoice % is already on this booking.', v_no using errcode = 'restrict_violation'; end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if v_side = 'purchase' then
    if v_path is null then raise exception 'Choose the invoice file.' using errcode = 'restrict_violation'; end if;
    v_from := coalesce(v_name, case v_party when 'line' then v_line else v_cust end);
    if v_bk is not null and v_party = 'line' and v_buy in ('freight', 'local') then
      v_doc := public.kl_line_invoice_add(v_bk, v_buy, v_path, p ->> 'file_name', v_from, p ->> 'vendor_no'); v_title := coalesce(v_title, case v_buy when 'freight' then 'Line freight invoice' else 'Line local invoice' end);
    else v_doc := public.purchase_doc_add(null, v_ff, v_bk, v_path, p ->> 'file_name', v_from, p ->> 'vendor_no'); end if;
  elsif v_path is not null then
    if v_path not like v_folder or not exists (select 1 from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = v_path) then
      raise exception 'The file did not arrive. Upload it again.' using errcode = 'restrict_violation'; end if;
    if coalesce(p ->> 'type', '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only a PDF, JPG or PNG can be uploaded.' using errcode = 'check_violation'; end if;
    if v_ff is not null then
      select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = v_ff and slot = 'STEP_FILE';
      v_ext := lower(substring(coalesce(p ->> 'file_name', '') from '\.([A-Za-z0-9]{1,5})$'));
      perform set_config('app.key_change', '1', true);
      insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name, payload)
      values (v_ten, v_ff, 'STEP_FILE', v_ver, 'upload', 'Uploaded', regexp_replace(v_ref, '[^A-Za-z0-9]+', '-', 'g') || '_sales_invoice_' || v_ver || coalesce('.' || v_ext, ''), p ->> 'type', nullif(p ->> 'size', '')::bigint, v_path, auth.uid(), coalesce(v_me, 'Staff'),
              jsonb_build_object('step_code', 'invoice_other', 'original_name', p ->> 'file_name')) returning id into v_file;
      perform set_config('app.key_change', '', true);
    end if;
  end if;
  insert into public.ff_invoice_steps (tenant_id, ff_shipment_id, booking_id, side, kind, no, party, party_name, title, doc_id, file_id, file_path, file_name, sent_on, sent_by, sent_by_name, sent_at, created_by, created_by_name)
  values (v_ten, v_ff, v_bk, v_side, v_kind, v_no, v_party, v_name, v_title, v_doc, v_file, case when v_bk is not null and v_side = 'sales' then v_path end, case when v_bk is not null and v_side = 'sales' and v_path is not null then left(coalesce(p ->> 'file_name', 'Invoice'), 200) end,
          case when v_side = 'purchase' then coalesce(v_on, v_today) end, case when v_side = 'purchase' then auth.uid() end, case when v_side = 'purchase' then coalesce(v_me, 'Staff') end,
          case when v_side = 'purchase' then now() end, auth.uid(), coalesce(v_me, 'Staff')) returning id into v_id;
  if v_side = 'sales' and v_on is not null then perform public.ff_invoice_step_mark(v_id, v_on); end if;
  return v_id;
end $$;
select pg_temp.swap('public.ff_invoice_step_remove(uuid)', '  perform public._ff_invoice_may(e.ff_shipment_id);', '  if e.booking_id is not null then perform public._bk_invoice_may(e.booking_id); else perform public._ff_invoice_may(e.ff_shipment_id); end if;');

create or replace function public.kl_invoice_steps_list(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_do boolean; v_open boolean := public._purchase_doc_may_open();
begin
  select * into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id();
  if not found or not public.can_read_nvocc() or not public.acc_gate('rb.lifecycle.invoice_steps.view', public.auth_role() = 'admin') then return null; end if;
  v_do := public.acc_gate('rb.lifecycle.invoice_steps.use', false) and (public.is_admin() or not exists (select 1 from public.booking_milestones where booking_id = p_booking and key = 'lc_close' and completed_at is not null));
  return jsonb_build_object('may', v_do, 'may_buy', v_do and public._purchase_doc_may_add(), 'line', b.shipping_line, 'customer', b.booking_party_name, 'next_local', public._bk_next_local(p_booking),
   'line_freight', exists (select 1 from public.sales_purchase_docs where booking_id = p_booking and kind = 'freight' and removed_at is null), 'rows', coalesce((select jsonb_agg(x.j order by x.o, x.no nulls last, x.at) from (
    select case e.side when 'sales' then case e.kind when 'freight' then 1 when 'local' then 2 else 3 end else 4 end o, e.no, e.created_at at, jsonb_build_object('id', e.id, 'side', e.side, 'kind', e.kind, 'no', e.no, 'party', e.party,
        'who', coalesce(e.party_name, case e.party when 'line' then coalesce(nullif(b.shipping_line, ''), 'the line') when 'customer' then 'customer' end), 'title', e.title, 'on', e.sent_on, 'by', e.sent_by_name, 'ready', public._ff_invoice_row_ready(e),
        'invoice', (select jsonb_build_object('id', i.id, 'ref', coalesce(i.erp_ref, i.invoice_no), 'doc', i.doc_kind, 'approved', public._ff_invoice_row_ready(e)) from public.invoices i where i.id = e.invoice_id),
        'file', coalesce(case when e.file_path is not null then jsonb_build_object('path', e.file_path, 'name', e.file_name) end,
                         (select jsonb_build_object('path', case when v_open or d.uploaded_by = auth.uid() then d.path end, 'name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end) from public.sales_purchase_docs d where d.id = e.doc_id)),
        'may_remove', v_do and e.invoice_id is null and (e.created_by = auth.uid() or public.is_admin())) j
      from public.ff_invoice_steps e where e.booking_id = p_booking and e.removed_at is null and (e.doc_id is null or exists (select 1 from public.sales_purchase_docs d where d.id = e.doc_id and d.removed_at is null))
    union all -- purchases uploaded on Invoicing stand here too
    select 4, null, d.created_at, jsonb_build_object('id', 'doc:' || d.id, 'side', 'purchase', 'kind', 'other', 'party', 'other', 'title', case d.kind when 'freight' then 'Line freight invoice' when 'local' then 'Line local invoice' end,
        'who', coalesce(case when v_open or d.uploaded_by = auth.uid() then d.vendor end, case when d.kind <> 'other' then 'the line' else 'a vendor' end), 'on', (d.created_at at time zone 'Asia/Kolkata')::date, 'by', d.uploaded_by_name, 'ready', true,
        'file', jsonb_build_object('path', case when v_open or d.uploaded_by = auth.uid() then d.path end, 'name', case when v_open or d.uploaded_by = auth.uid() then d.file_name else 'Purchase invoice' end), 'may_remove', false)
      from public.sales_purchase_docs d where d.booking_id = p_booking and d.removed_at is null and d.confirmed_at is not null and not exists (select 1 from public.ff_invoice_steps e where e.doc_id = d.id)) x), '[]'::jsonb));
end $$;

/* Sales invoices yet to be made: NVOCC bookings too */
create or replace function public.sales_yet_to_make() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when auth.uid() is null or not (public._purchase_doc_may_add() or public._purchase_doc_may_open()) then null else coalesce(jsonb_agg(x.j order by x.since, x.ref), '[]'::jsonb) end from (
    select min(d.created_at) since, coalesce(s.ref, b.booking_ref) ref, jsonb_build_object('ff_id', s.id, 'booking_ref', b.booking_ref, 'ref', coalesce(s.ref, b.booking_ref), 'customer', coalesce(s.customer_name, b.booking_party_name), 'line', coalesce(s.line_name, b.shipping_line),
             'freight', count(*) filter (where d.kind = 'freight'), 'local', count(*) filter (where d.kind = 'local'), 'other', count(*) filter (where d.kind = 'other'), 'since', (min(d.created_at) at time zone 'Asia/Kolkata')::date,
             'days', (now() at time zone 'Asia/Kolkata')::date - (min(d.created_at) at time zone 'Asia/Kolkata')::date) j
      from public.sales_purchase_docs d left join public.ff_shipments s on s.id = d.ff_shipment_id left join public.bookings b on b.id = d.booking_id and d.ff_shipment_id is null
     where d.tenant_id = public.auth_tenant_id() and d.removed_at is null and d.confirmed_at is not null
       and (s.id is not null and s.deleted_at is null and not coalesce(s.is_test, false) and coalesce(s.workflow_status, '') <> 'Cancelled' or b.id is not null and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false))
       and not exists (select 1 from public.sales_purchase_links l join public.invoices i on i.id = l.invoice_id where l.doc_id = d.id and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void'))
     group by s.id, s.ref, s.customer_name, s.line_name, b.id, b.booking_ref, b.booking_party_name, b.shipping_line) x $$;

/* ---- agent SOA: the days from the same clock as Free days and MNR (discharge day = day 1), once the empty is back. The step names it read are gone, so it never filled. */
do $m$ declare d text := pg_get_functiondef('public.soa_refresh(uuid)'::regprocedure); n text; begin
  n := regexp_replace(d, 'select \(select \(ct2\.done_on\).*?into v_days;', 'v_days := (select r.days_used from public._detention_rows(v_ten, true) r where r.ff_id = c.sid and coalesce(r.container_no, '''') = coalesce(c.container_no, '''') and r.returned_on is not null limit 1);', 's');
  if n = d then raise exception 'soa not matched'; end if; execute n; end $m$;

revoke all on function public._bk_next_local(uuid), public._bk_invoice_rows_sync(uuid), public.tg_kl_invoice_ticked(), public._bk_invoice_may(uuid) from public, anon, authenticated;
revoke all on function public.kl_invoice_step_tick(uuid, text, date), public.kl_line_invoice_add(uuid, text, text, text, text, text, uuid), public.kl_invoice_steps_list(uuid) from public, anon;
grant execute on function public.kl_invoice_step_tick(uuid, text, date), public.kl_line_invoice_add(uuid, text, text, text, text, text, uuid), public.kl_invoice_steps_list(uuid) to authenticated;
