-- A second run stops here and changes nothing; 3543_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3543 and signature = '(done)') then raise exception '3543 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3543 · Surveyor's port invoices at Kinetic: only our own containers' share is booked (kagree d; D8, D9)
--
-- What: * one invoice of the surveyor holds containers of several parties. Every container line is matched to our NVOCC booking; a line of another party is
--         kept and marked "other party" and costs us nothing;
--       * the lines have to make the invoice's own amount before tax, so nothing is forgotten. Our tax share follows our share of the amount;
--       * the way a lump sum was split is kept (by TEU, equal per container, or typed), with who checked and saved it;
--       * the same invoice of the same vendor can stand only once, also when it was uploaded as a purchase invoice before; a container charged twice for
--         the same thing is told before saving;
--       * our share stands once in Invoicing's purchases (as one purchase invoice, for the amount WE pay), so it is paid and matched with the bank as every other;
--       * each booking's port cost can be read for the booking, and counts in Kinetic's profit (3544). This is the vendor's own invoice, so accounts staff
--         may see it like the lines' invoices; no buy, sell or profit is shown with it.
-- Rights: the same as purchase invoices today (_purchase_doc_may_add / _purchase_doc_may_open). Taking one off: who saved it or an Admin, with a reason.
-- Undo: 3543_undo.sql

create table if not exists public.kl_port_invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  vendor text not null, invoice_no text not null, inv_date date not null, due_date date,
  currency text not null default 'INR' check (currency in ('INR', 'USD', 'EUR', 'AED')),
  taxable numeric not null check (taxable > 0), gst numeric not null default 0 check (gst >= 0), total numeric not null,
  our_taxable numeric not null, our_gst numeric not null, our_total numeric not null,
  split_method text not null check (split_method in ('container', 'teu', 'equal', 'typed')),
  note text, doc_id uuid references public.sales_purchase_docs(id) on delete set null,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(),
  removed_at timestamptz, removed_by text, remove_reason text
);
create unique index if not exists kl_port_invoices_once on public.kl_port_invoices (tenant_id, public._purchase_tight(vendor), public._purchase_tight(invoice_no)) where removed_at is null;
create table if not exists public.kl_port_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  port_invoice_id uuid not null references public.kl_port_invoices(id) on delete cascade,
  sort int not null, container_no text, size text, charge text, amount numeric not null check (amount >= 0),
  booking_id uuid references public.bookings(id) on delete restrict,      -- null: another party's
  check (booking_id is null or container_no is not null)
);
create index if not exists kl_port_invoice_lines_inv on public.kl_port_invoice_lines (port_invoice_id);
create index if not exists kl_port_invoice_lines_bk on public.kl_port_invoice_lines (booking_id) where booking_id is not null;
create index if not exists kl_port_invoice_lines_cn on public.kl_port_invoice_lines (container_no) where container_no is not null;
do $$ declare t text; begin
  foreach t in array array['kl_port_invoices', 'kl_port_invoice_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "port invoices money roles read" on public.%I', t);
    execute format('create policy "port invoices money roles read" on public.%I for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public._purchase_doc_may_open()))', t);
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
end $$;

create or replace function public._kl_port_may(p_write boolean) returns uuid
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if v_ten is null or not public.kl_tenant(v_ten) then raise exception 'Port invoices are a Kinetic feature.' using errcode = '42501'; end if;
  if p_write and not public._purchase_doc_may_add() then raise exception 'You cannot add port invoices.' using errcode = '42501'; end if;
  if not p_write and not (public._purchase_doc_may_open() or public._purchase_doc_may_add()) then raise exception 'You cannot see port invoices.' using errcode = '42501'; end if;
  return v_ten;
end $$;
revoke all on function public._kl_port_may(boolean) from public, anon, authenticated;

-- which of our bookings each container was on; the one closest to the invoice date first
create or replace function public.kl_port_match(p_boxes text[], p_date date) returns table (container_no text, booking_id uuid, booking_ref text, direction text, pol text, pod text, day date, size text, away int)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._kl_port_may(true); v_b text[]; v_d date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  if cardinality(coalesce(p_boxes, '{}')) > 500 then raise exception 'Too many containers at once.'; end if;
  select coalesce(array_agg(distinct public._purchase_tight(x)), '{}') into v_b from unnest(p_boxes) x where public._purchase_tight(x) is not null;
  return query
  with hit as (
    select public._purchase_tight(c.container_no) no, bc.booking_id bid, bc.size_group sz from public.booking_containers bc join public.containers c on c.id = bc.container_id
     where bc.tenant_id = v_ten and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking') and public._purchase_tight(c.container_no) = any (v_b)
    union
    select public._purchase_tight(d ->> 'containerNo'), b.id, nullif(d ->> 'containerType', '') from public.bookings b cross join lateral jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]'::jsonb end) d
     where b.tenant_id = v_ten and b.module = 'nvocc' and public._purchase_tight(d ->> 'containerNo') = any (v_b))
  select h.no, b.id, b.booking_ref, b.direction, b.pol, b.pod, x.d, max(coalesce(h.sz, b.container_type)), abs(x.d - v_d)
    from hit h join public.bookings b on b.id = h.bid and b.tenant_id = v_ten and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
    cross join lateral (select coalesce(case when b.direction = 'Import' then coalesce(b.arrival_date, b.eta::date, b.etd::date) else b.etd::date end, b.booking_date, b.created_at::date) d) x
   group by h.no, b.id, x.d order by h.no, abs(x.d - v_d), b.booking_ref;
end $$;

-- before saving: the same invoice again (stop), or a container already charged for the same thing (warn)
create or replace function public.kl_port_invoice_check(p_vendor text, p_no text, p_lines jsonb default '[]'::jsonb, p_except uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._kl_port_may(true); v_stop text; v_warn text[];
begin
  select format('%s is already saved here, by %s on %s.', i.invoice_no, coalesce(i.created_by_name, 'somebody'), to_char(i.created_at at time zone 'Asia/Kolkata', 'DD/MM/YYYY')) into v_stop from public.kl_port_invoices i
   where i.tenant_id = v_ten and i.removed_at is null and i.id is distinct from p_except and left(public._purchase_tight(i.vendor), 6) = left(public._purchase_tight(p_vendor), 6) and public._purchase_tight(i.invoice_no) = public._purchase_tight(p_no) limit 1;
  if v_stop is null then
    select format('%s is already in the purchase invoices%s, by %s on %s. Remove it there first, so it is not booked twice.', d.vendor_invoice_no, coalesce(' of ' || b.booking_ref, ''), d.uploaded_by_name, to_char(d.created_at at time zone 'Asia/Kolkata', 'DD/MM/YYYY')) into v_stop
      from public.sales_purchase_docs d left join public.bookings b on b.id = d.booking_id
     where d.tenant_id = v_ten and d.removed_at is null and length(public._purchase_tight(p_no)) >= 3 and public._purchase_tight(d.vendor_invoice_no) = public._purchase_tight(p_no)
       and (d.vendor is null or left(public._purchase_tight(d.vendor), 6) = left(public._purchase_tight(p_vendor), 6))
       and not exists (select 1 from public.kl_port_invoices i where i.doc_id = d.id and i.id is not distinct from p_except) limit 1;
  end if;
  select array_agg(distinct format('%s was already charged%s on %s of %s.', l.container_no, coalesce(' ' || l.charge, ''), i.invoice_no, to_char(i.inv_date, 'DD/MM/YYYY'))) into v_warn
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) n join public.kl_port_invoice_lines l on l.tenant_id = v_ten and l.container_no = public._purchase_tight(n ->> 'container_no') and l.booking_id is not null
      and coalesce(lower(trim(l.charge)), '') = coalesce(lower(trim(n ->> 'charge')), '') and l.booking_id::text = n ->> 'booking_id'
    join public.kl_port_invoices i on i.id = l.port_invoice_id and i.removed_at is null and i.id is distinct from p_except;
  return jsonb_build_object('stop', v_stop, 'warn', to_jsonb(coalesce(v_warn, '{}')));
end $$;

create or replace function public._kl_port_doc(p_id uuid, p_path text, p_file text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare i public.kl_port_invoices%rowtype; v_doc uuid; v_ours int; v_all int;
begin
  select * into i from public.kl_port_invoices where id = p_id;
  if i.our_total <= 0 then raise exception 'None of the containers is ours, so there is nothing to pay.'; end if;
  v_doc := public.purchase_doc_add(null, null, null, p_path, p_file, i.vendor, i.invoice_no);
  select count(distinct container_no) filter (where booking_id is not null), count(*) into v_ours, v_all from public.kl_port_invoice_lines where port_invoice_id = i.id;
  update public.sales_purchase_docs set kind = 'other', inv_date = i.inv_date, inv_due = i.due_date, inv_currency = i.currency, inv_taxable = i.our_taxable, inv_gst = i.our_gst, inv_total = i.our_total,
         inv_read = jsonb_build_object('charges', '[]'::jsonb, 'bl', null, 'text', format('PORT CHARGES: our share for %s containers. The whole invoice is %s %s.', v_ours, i.currency, i.total),
                                       'boxes', (select coalesce(jsonb_agg(distinct l.container_no), '[]'::jsonb) from public.kl_port_invoice_lines l where l.port_invoice_id = i.id and l.booking_id is not null)),
         inv_checked_by = i.created_by_name, inv_checked_at = now() where id = v_doc;
  update public.kl_port_invoices set doc_id = v_doc where id = i.id;
  return v_doc;
end $$;
revoke all on function public._kl_port_doc(uuid, text, text) from public, anon, authenticated;

create or replace function public.kl_port_invoice_save(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public._kl_port_may(true); v_tax numeric := nullif(p ->> 'taxable', '')::numeric; v_gst numeric := coalesce(nullif(p ->> 'gst', '')::numeric, 0);
        v_chk jsonb; v_sum numeric := 0; v_our numeric := 0; v_ogst numeric; v_id uuid; l jsonb; n int := 0; v_amt numeric; v_bk uuid; v_no text; v_me text;
begin
  if nullif(trim(p ->> 'vendor'), '') is null then raise exception 'Type who sent the invoice.'; end if;
  if public._purchase_tight(p ->> 'invoice_no') is null then raise exception 'Type the invoice number.'; end if;
  if nullif(p ->> 'inv_date', '') is null then raise exception 'Type the invoice date.'; end if;
  if (p ->> 'inv_date')::date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The invoice date is in the future.'; end if;
  if v_tax is null or v_tax <= 0 then raise exception 'Type the invoice amount before tax.'; end if;
  if v_gst < 0 then raise exception 'The tax cannot be below zero.'; end if;
  if coalesce(p ->> 'split_method', '') not in ('container', 'teu', 'equal', 'typed') then raise exception 'Choose how the amount is split.'; end if;
  perform pg_advisory_xact_lock(hashtext('kl_port_invoice:' || v_ten::text || coalesce(public._purchase_tight(p ->> 'invoice_no'), '')));
  v_chk := public.kl_port_invoice_check(p ->> 'vendor', p ->> 'invoice_no', '[]'::jsonb, null);
  if v_chk ->> 'stop' is not null then raise exception '%', v_chk ->> 'stop' using errcode = 'unique_violation'; end if;
  if jsonb_typeof(p -> 'lines') is distinct from 'array' or jsonb_array_length(p -> 'lines') = 0 then raise exception 'Add the containers of the invoice.'; end if;
  if jsonb_array_length(p -> 'lines') > 1000 then raise exception 'Too many lines on one invoice.'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.kl_port_invoices (tenant_id, vendor, invoice_no, inv_date, due_date, currency, taxable, gst, total, our_taxable, our_gst, our_total, split_method, note, created_by_name)
  values (v_ten, left(trim(p ->> 'vendor'), 200), left(trim(p ->> 'invoice_no'), 100), (p ->> 'inv_date')::date, nullif(p ->> 'due_date', '')::date, coalesce(nullif(p ->> 'currency', ''), 'INR'), v_tax, v_gst, v_tax + v_gst, 0, 0, 0,
          p ->> 'split_method', nullif(left(trim(p ->> 'note'), 500), ''), v_me) returning id into v_id;
  for l in select * from jsonb_array_elements(p -> 'lines') loop
    n := n + 1; v_amt := round(nullif(l ->> 'amount', '')::numeric, 2); v_bk := nullif(l ->> 'booking_id', '')::uuid; v_no := public._purchase_tight(l ->> 'container_no');
    if v_amt is null or v_amt < 0 then raise exception 'Line % (%) has no amount.', n, coalesce(v_no, 'other party'); end if;
    if v_bk is not null then
      if v_no is null then raise exception 'Line % is ours but has no container number.', n; end if;
      if not exists (select 1 from public.bookings b where b.id = v_bk and b.tenant_id = v_ten and b.module = 'nvocc') then raise exception 'The booking of % was not found.', v_no; end if;
      if not exists (select 1 from public.kl_port_match(array[v_no], (p ->> 'inv_date')::date) m where m.booking_id = v_bk) then raise exception '% is not on the booking chosen for it.', v_no; end if;
      v_our := v_our + v_amt;
    end if;
    v_sum := v_sum + v_amt;
    insert into public.kl_port_invoice_lines (tenant_id, port_invoice_id, sort, container_no, size, charge, amount, booking_id)
    values (v_ten, v_id, n, v_no, nullif(left(trim(l ->> 'size'), 20), ''), nullif(left(trim(l ->> 'charge'), 120), ''), v_amt, v_bk);
  end loop;
  if abs(v_sum - v_tax) > 1 then raise exception 'The lines make % but the invoice is % before tax. Correct a line, or add the rest as another party''s.', to_char(v_sum, 'FM999,999,999,990.00'), to_char(v_tax, 'FM999,999,999,990.00'); end if;
  v_ogst := round(v_gst * v_our / nullif(v_sum, 0), 2);
  if v_our <= 0 then raise exception 'None of the containers is ours, so there is nothing to book.'; end if;
  update public.kl_port_invoices set our_taxable = v_our, our_gst = coalesce(v_ogst, 0), our_total = v_our + coalesce(v_ogst, 0) where id = v_id;
  if nullif(p ->> 'path', '') is not null then perform public._kl_port_doc(v_id, p ->> 'path', p ->> 'file_name'); end if;
  return v_id;
end $$;

-- the paper can come later
create or replace function public.kl_port_invoice_file(p_id uuid, p_path text, p_file text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public._kl_port_may(true);
begin
  perform 1 from public.kl_port_invoices where id = p_id and tenant_id = v_ten and removed_at is null and doc_id is null for update;
  if not found then raise exception 'That invoice has its file already, or it was taken off.'; end if;
  perform public._kl_port_doc(p_id, p_path, p_file);
end $$;

create or replace function public.kl_port_invoice_remove(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public._kl_port_may(true); i public.kl_port_invoices%rowtype;
begin
  select * into i from public.kl_port_invoices where id = p_id and tenant_id = v_ten and removed_at is null for update;
  if not found then raise exception 'That invoice is not there any more.'; end if;
  if not (public.is_admin() or i.created_by = auth.uid()) then raise exception 'Only who saved it or an Admin can take it off.' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for taking it off.'; end if;
  update public.kl_port_invoices set removed_at = now(), removed_by = (select name from public.profiles where id = auth.uid()), remove_reason = trim(p_reason) where id = i.id;
  if i.doc_id is not null and exists (select 1 from public.sales_purchase_docs where id = i.doc_id and removed_at is null) then perform public.purchase_doc_remove(i.doc_id); end if;  -- refuses when it is paid or linked
end $$;

-- taken off from Invoicing: the costs go with it, so the two can never disagree
create or replace function public.tg_port_invoice_doc() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.removed_at is not null and old.removed_at is null then
    update public.kl_port_invoices set removed_at = now(), removed_by = (select name from public.profiles where id = auth.uid()), remove_reason = 'Removed from Invoicing' where doc_id = new.id and removed_at is null;
  end if;
  return null;
end $$;
revoke all on function public.tg_port_invoice_doc() from public, anon, authenticated;
drop trigger if exists kl_port_invoice_doc on public.sales_purchase_docs;
create trigger kl_port_invoice_doc after update of removed_at on public.sales_purchase_docs for each row execute function public.tg_port_invoice_doc();

create or replace function public.kl_port_invoice_list(p_id uuid default null, p_booking uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._kl_port_may(false); v_open boolean := public._purchase_doc_may_open();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'vendor', i.vendor, 'no', i.invoice_no, 'date', i.inv_date, 'due', i.due_date, 'currency', i.currency, 'taxable', i.taxable, 'gst', i.gst, 'total', i.total,
      'our_taxable', i.our_taxable, 'our_gst', i.our_gst, 'our_total', i.our_total, 'split', i.split_method, 'note', i.note, 'by', i.created_by_name, 'at', i.created_at, 'has_file', i.doc_id is not null, 'path', d.path,
      'paid', exists (select 1 from public.bank_txn_links k where k.purchase_doc_id = i.doc_id and k.removed_at is null), 'may_remove', public.is_admin() or i.created_by = auth.uid(),
      'ours', (select count(distinct l.container_no) from public.kl_port_invoice_lines l where l.port_invoice_id = i.id and l.booking_id is not null), 'others', (select count(*) from public.kl_port_invoice_lines l where l.port_invoice_id = i.id and l.booking_id is null),
      'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.booking_ref, 'boxes', x.n, 'amount', x.a) order by x.booking_ref), '[]'::jsonb) from (select b.id, b.booking_ref, count(distinct l.container_no) n, sum(l.amount) a from public.kl_port_invoice_lines l join public.bookings b on b.id = l.booking_id
           where l.port_invoice_id = i.id and (p_booking is null or b.id = p_booking) group by b.id, b.booking_ref) x),
      'lines', case when p_id is not null then (select jsonb_agg(jsonb_build_object('container_no', l.container_no, 'size', l.size, 'charge', l.charge, 'amount', l.amount, 'booking_id', l.booking_id, 'ref', b.booking_ref) order by l.sort) from public.kl_port_invoice_lines l left join public.bookings b on b.id = l.booking_id where l.port_invoice_id = i.id) end)
      order by i.inv_date desc, i.created_at desc)
    from public.kl_port_invoices i left join public.sales_purchase_docs d on d.id = i.doc_id
   where i.tenant_id = v_ten and i.removed_at is null and (v_open or i.created_by = auth.uid()) and (p_id is null or i.id = p_id)
     and (p_booking is null or exists (select 1 from public.kl_port_invoice_lines l where l.port_invoice_id = i.id and l.booking_id = p_booking))), '[]'::jsonb);
end $$;

do $$ declare f text; begin
  foreach f in array array['kl_port_match(text[], date)', 'kl_port_invoice_check(text, text, jsonb, uuid)', 'kl_port_invoice_save(jsonb)', 'kl_port_invoice_file(uuid, text, text)', 'kl_port_invoice_remove(uuid, text)', 'kl_port_invoice_list(uuid, uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

insert into public._functions_before (migration, signature, body) values (3543, '(done)', 'select 1');
