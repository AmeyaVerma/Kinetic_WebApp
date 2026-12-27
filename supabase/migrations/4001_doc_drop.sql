-- A second run stops here and changes nothing; 4001_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4001 and signature = '(done)') then raise exception '4001 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 4001 (27 Dec 2026): Doc Drop on Home, RKS and Kinetic. Files dropped on Home are filed on the booking they belong to. The reading is done in the person's own browser;
-- here: the tick box, finding the booking of a number, the record of who filed what and why, the short undo, and what a line's Master BL fills on an NVOCC booking.
-- It never makes an invoice or a draft of one: a purchase invoice is kept as a file only.

-- 1. The tick box, on for every staff login of both companies, off for Dhananjay at RKS. People on the MD view get it as one of that view's own ticks (Permissions), off for Capt. Khurana.
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values ('home.doc_drop.use', 'both', 'Home', 'Doc Drop on Home: do', 'use', null, 4313) on conflict (key) do nothing;
insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select 'home.doc_drop.use', t.id, 'Doc Drop on Home: do', 'Home', 'button', false, false, null, 4313 from public.tenants t where t.portal_code in ('rks', 'kinetic') on conflict (company_id, key) do nothing;
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, 'home.doc_drop.use', '4001: on for everyone at the start' from public.memberships m join public.tenants t on t.id = m.tenant_id join public.profiles p on p.id = m.user_id
 where t.portal_code in ('rks', 'kinetic') and p.role not in ('customer', 'agent') and not (t.portal_code = 'rks' and p.name = 'Dhananjay') and p.name !~* 'rohit khurana'
   and not exists (select 1 from public.access_grants x where x.tenant_id = m.tenant_id and x.user_id = m.user_id and x.key = 'home.doc_drop.use');
update public.access_sets set keys = (select array_agg(distinct k order by k) from unnest(keys || 'home.doc_drop.use'::text) k) where company_kind in ('rks', 'kinetic') and not ('home.doc_drop.use' = any (keys));
alter table public.memberships drop constraint if exists memberships_md_parts_known;
alter table public.memberships add constraint memberships_md_parts_known check (md_parts <@ array['agents', 'nvocc', 'freight', 'docdrop']);
update public.memberships m set md_parts = array_append(m.md_parts, 'docdrop') from public.profiles p where p.id = m.user_id and m.simple_view and p.name !~* 'rohit khurana' and not ('docdrop' = any (m.md_parts))
   and m.tenant_id in (select id from public.tenants where portal_code in ('rks', 'kinetic'));

-- 2. Who filed what. Written by the functions below only; staff of the company who hold the tick read it (the booking's own page shows the "Auto-filed" mark from it).
create table if not exists public.doc_drops (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  place text not null check (place in ('ff', 'nv', 'purchase')),
  row_id uuid not null,
  ff_shipment_id uuid, booking_id uuid,
  booking_ref text, slot text not null, file_name text not null,
  how text not null check (how in ('auto', 'picked')),
  why text, asked jsonb,
  user_id uuid not null, user_name text not null, created_at timestamptz not null default now(),
  undone_at timestamptz, undone_by_name text
);
create index if not exists doc_drops_ff_idx on public.doc_drops (ff_shipment_id) where ff_shipment_id is not null;
create index if not exists doc_drops_nv_idx on public.doc_drops (booking_id) where booking_id is not null;
create index if not exists doc_drops_when_idx on public.doc_drops (tenant_id, created_at desc);
alter table public.doc_drops enable row level security;
drop policy if exists doc_drops_read on public.doc_drops;
create policy doc_drops_read on public.doc_drops for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
revoke all on table public.doc_drops from public, anon, authenticated;
grant select on table public.doc_drops to authenticated;

-- 3. What a Master BL filled on an NVOCC booking, before and after.
create table if not exists public.nv_bl_fills (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  document_id uuid not null, before jsonb not null, after jsonb not null, refused jsonb not null default '{}',
  created_by uuid, created_by_name text, created_at timestamptz not null default now()
);
create index if not exists nv_bl_fills_booking_idx on public.nv_bl_fills (booking_id);
alter table public.nv_bl_fills enable row level security;
drop policy if exists nv_bl_fills_read on public.nv_bl_fills;
create policy nv_bl_fills_read on public.nv_bl_fills for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_nvocc()) and not (select public._portal_fenced()));
revoke all on table public.nv_bl_fills from public, anon, authenticated;
grant select on table public.nv_bl_fills to authenticated;

create or replace function public._doc_drop_ok() returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and public.is_staff() and not public._portal_fenced() and (public.is_admin() or public.can('home.doc_drop.use'))
     and exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and t.portal_code in ('rks', 'kinetic')) $$;
revoke all on function public._doc_drop_ok() from public, anon, authenticated;

-- 4. The bookings a number stands on. Runs as the person (columns named one by one: money columns are closed to staff), so nobody finds a booking they may not open.
create or replace function public.doc_drop_find(p_nos text[]) returns table (no text, how text, kind text, id uuid, ref text, customer text, route text, direction text, mbl_no text, hbl_no text, live boolean)
language sql stable set search_path = public as $$
  with n as (select distinct regexp_replace(upper(x), '[^A-Z0-9]', '', 'g') k from unnest(p_nos[1:60]) x where length(regexp_replace(upper(x), '[^A-Z0-9]', '', 'g')) between 5 and 40),
  f as (select s.id, s.ref, s.hbl_no, s.mbl_no, s.line_booking_no, s.carrier_booking_ref, s.agent_booking_no, s.awb_no, s.customer_name, s.port_of_loading, s.origin, s.destination, s.closed_at, s.workflow_status, coalesce(s.booking_type, '') dir from public.ff_shipments s where s.tenant_id = (select public.auth_tenant_id()) and s.deleted_at is null and not s.is_test),
  b as (select k.id, k.booking_ref, k.hbl_no, k.mbl_no, k.customer_reference, k.container_nos, k.booking_party_name, k.pol, k.pod, k.direction, k.cancelled, k.workflow_status from public.bookings k where k.tenant_id = (select public.auth_tenant_id()) and k.module = 'nvocc' and not coalesce(k.is_test, false) and not coalesce(k.voided, false)),
  hit as (
    select n.k, v.how, 'ff' kind, f.id from f cross join lateral (values ('ref', f.ref), ('hbl', f.hbl_no), ('mbl', f.mbl_no), ('booking', f.line_booking_no), ('booking', f.carrier_booking_ref), ('booking', f.agent_booking_no), ('awb', f.awb_no)) v(how, val) cross join lateral regexp_split_to_table(v.val, '[,;\n]') w(val) -- one box can hold two numbers
      join n on n.k = regexp_replace(upper(w.val), '[^A-Z0-9]', '', 'g')
    union select n.k, 'container', 'ff', c.ff_shipment_id from public.ff_containers c join n on n.k = regexp_replace(upper(c.container_no), '[^A-Z0-9]', '', 'g') where c.ff_shipment_id in (select f.id from f)
    union select n.k, v.how, 'nv', b.id from b cross join lateral (values ('ref', b.booking_ref), ('hbl', b.hbl_no), ('mbl', b.mbl_no), ('booking', b.customer_reference)) v(how, val) cross join lateral regexp_split_to_table(v.val, '[,;\n]') w(val) join n on n.k = regexp_replace(upper(w.val), '[^A-Z0-9]', '', 'g')
    union select n.k, 'hbl', 'nv', l.booking_id from public.bls l join n on n.k = regexp_replace(upper(l.bl_number), '[^A-Z0-9]', '', 'g') where l.booking_id in (select b.id from b) and l.status <> 'Cancelled'
    union select n.k, 'container', 'nv', b.id from b cross join lateral unnest(b.container_nos) c(v) join n on n.k = regexp_replace(upper(c.v), '[^A-Z0-9]', '', 'g')
    union select n.k, 'invoice', case when i.ff_shipment_id is null then 'nv' else 'ff' end, coalesce(i.ff_shipment_id, i.booking_id) from public.invoices i join n on n.k in (regexp_replace(upper(i.invoice_no), '[^A-Z0-9]', '', 'g'), regexp_replace(upper(i.proforma_no), '[^A-Z0-9]', '', 'g'))
      where i.tenant_id = (select public.auth_tenant_id()) and i.type = 'AR' and i.deleted_at is null and coalesce(i.ff_shipment_id, i.booking_id) is not null)
  select h.k, h.how, h.kind, f.id, f.ref, f.customer_name, concat_ws(' to ', nullif(coalesce(f.port_of_loading, f.origin), ''), nullif(f.destination, '')), f.dir, f.mbl_no, f.hbl_no, f.closed_at is null and f.workflow_status is distinct from 'Cancelled' from hit h join f on h.kind = 'ff' and f.id = h.id
  union all
  select h.k, h.how, h.kind, b.id, b.booking_ref, b.booking_party_name, concat_ws(' to ', nullif(b.pol, ''), nullif(b.pod, '')), b.direction, b.mbl_no, b.hbl_no, not coalesce(b.cancelled, false) and coalesce(b.workflow_status, '') not in ('Closed', 'Cancelled') from hit h join b on h.kind = 'nv' and b.id = h.id
  limit 200 $$;
revoke all on function public.doc_drop_find(text[]) from public, anon;
grant execute on function public.doc_drop_find(text[]) to authenticated;

-- 5. The record of one filing. The file itself went in by the same doors as an upload on the booking; this only finds it again by its path.
create or replace function public.doc_drop_log(p_place text, p_path text, p_how text, p_file text, p_why text default null, p_asked jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); d public.doc_drops%rowtype;
begin
  if not public._doc_drop_ok() then raise exception 'You do not have Doc Drop. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if p_place = 'ff' then
    select f.id, f.ff_shipment_id, s.ref, f.slot into d.row_id, d.ff_shipment_id, d.booking_ref, d.slot from public.ff_doc_files f join public.ff_shipments s on s.id = f.ff_shipment_id
     where f.tenant_id = v_t and f.storage_path = p_path and f.uploaded_by = auth.uid() and f.deleted_at is null and f.uploaded_at > now() - interval '15 minutes';
  elsif p_place = 'nv' then
    select f.id, f.booking_id, b.booking_ref, f.doc_type into d.row_id, d.booking_id, d.booking_ref, d.slot from public.booking_documents f join public.bookings b on b.id = f.booking_id
     where f.tenant_id = v_t and f.storage_path = p_path and f.removed_at is null and f.uploaded_at > now() - interval '15 minutes'
       and exists (select 1 from storage.objects o where o.bucket_id = 'booking-documents' and o.name = p_path and coalesce(o.owner_id, o.owner::text) = auth.uid()::text);
  elsif p_place = 'purchase' then
    select f.id, f.ff_shipment_id, f.booking_id, coalesce(s.ref, b.booking_ref), 'PURCHASE' into d.row_id, d.ff_shipment_id, d.booking_id, d.booking_ref, d.slot from public.sales_purchase_docs f
      left join public.ff_shipments s on s.id = f.ff_shipment_id left join public.bookings b on b.id = f.booking_id
     where f.tenant_id = v_t and f.path = p_path and f.uploaded_by = auth.uid() and f.removed_at is null and f.created_at > now() - interval '15 minutes';
  end if;
  if d.row_id is null then raise exception 'That file is not there.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.doc_drops x where x.row_id = d.row_id and x.tenant_id = v_t) then raise exception 'That file is already noted.' using errcode = 'unique_violation'; end if;
  insert into public.doc_drops (tenant_id, place, row_id, ff_shipment_id, booking_id, booking_ref, slot, file_name, how, why, asked, user_id, user_name)
  values (v_t, p_place, d.row_id, d.ff_shipment_id, d.booking_id, d.booking_ref, d.slot, left(coalesce(p_file, 'file'), 200), p_how, left(p_why, 500), case when length(p_asked::text) < 4000 then p_asked end,
          auth.uid(), coalesce((select name from public.profiles where id = auth.uid()), 'Staff')) returning id into d.id;
  return d.id;
end $$;
revoke all on function public.doc_drop_log(text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.doc_drop_log(text, text, text, text, text, jsonb) to authenticated;

-- 6. The fill of an NVOCC booking from the line's Master BL: only where the booking is empty, never a value staff took off before.
create or replace function public.nv_bl_fill(p_doc uuid, p_patch jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.booking_documents%rowtype; b public.bookings%rowtype; v_row jsonb; k text; v text; v_before jsonb := '{}'; v_after jsonb := '{}'; v_no jsonb := '{}';
  allowed text[] := array['mbl_no', 'mbl_date', 'vessel_name', 'voyage_no', 'pol', 'pod', 'packages', 'package_type', 'gross_weight_kg', 'net_weight_kg', 'commodity', 'hs_code'];
begin
  select * into d from public.booking_documents where id = p_doc and tenant_id = public.auth_tenant_id() and removed_at is null and doc_type = 'Master BL';
  if not found then raise exception 'That MBL file does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_staff() and not public._portal_fenced() and public.can_write_documents()) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into b from public.bookings where id = d.booking_id and module = 'nvocc' for update;
  if not found or coalesce(b.cancelled, false) or coalesce(b.voided, false) then raise exception 'That booking is not open.' using errcode = 'restrict_violation'; end if;
  -- a second file of the same booking with another BL number fills nothing: a person decides
  if public._bl_tight(b.mbl_no) is not null and public._bl_tight(p_patch ->> 'mbl_no') is distinct from public._bl_tight(b.mbl_no) then return jsonb_build_object('written', '{}'::jsonb, 'refused', jsonb_build_object('mbl_no', 'the booking has another MBL number')); end if;
  v_row := to_jsonb(b);
  for k, v in select key, btrim(value #>> '{}') from jsonb_each(coalesce(p_patch, '{}')) loop
    if not (k = any (allowed)) or coalesce(v, '') = '' or length(v) > 300 then continue; end if;
    if k in ('vessel_name', 'voyage_no') and b.voyage_id is not null then continue; end if; -- the voyage picked on the booking says it
    if k in ('vessel_name', 'voyage_no', 'pol', 'pod', 'commodity', 'package_type') and public._bl_heading(v) then v_no := v_no || jsonb_build_object(k, 'a printed heading, not a value'); continue; end if;
    if coalesce(nullif(btrim(coalesce(v_row ->> k, '')), ''), '0') !~ '^0(\.0+)?$' then continue; end if;
    if exists (select 1 from public.audit_log a where a.table_name = 'bookings' and a.record_id = b.id and a.action = 'UPDATE' and a.actor_id is not null and a.old_data ->> k = v and a.new_data ->> k is distinct from v) then
      v_no := v_no || jsonb_build_object(k, 'staff removed this value before'); continue; end if;
    begin
      execute format('update public.bookings set %I = $1::%s where id = $2', k, case when k = 'mbl_date' then 'date' when k in ('gross_weight_kg', 'net_weight_kg') then 'numeric' when k = 'packages' then 'integer' else 'text' end) using v, b.id;
      v_before := v_before || jsonb_build_object(k, v_row -> k); v_after := v_after || jsonb_build_object(k, v);
    exception when others then v_no := v_no || jsonb_build_object(k, sqlerrm); end;
  end loop;
  if v_after <> '{}' or v_no <> '{}' then
    insert into public.nv_bl_fills (tenant_id, booking_id, document_id, before, after, refused, created_by, created_by_name)
    values (b.tenant_id, b.id, d.id, v_before, v_after, v_no, auth.uid(), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'));
  end if;
  return jsonb_build_object('written', v_after, 'refused', v_no);
end $$;
revoke all on function public.nv_bl_fill(uuid, jsonb) from public, anon;
grant execute on function public.nv_bl_fill(uuid, jsonb) to authenticated;

-- 7. The short undo: the person who filed it (or an Admin), within 15 minutes. The file goes to Removed files, and a field the file filled goes back to what it was if nobody changed it since.
create or replace function public.doc_drop_undo(p_id uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare d public.doc_drops%rowtype; r record; k text; v_me text; v_back text[] := '{}'; n int;
begin
  select * into d from public.doc_drops where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found or not public._doc_drop_ok() then raise exception 'That filing does not exist.' using errcode = 'no_data_found'; end if;
  if d.undone_at is not null then raise exception 'It is already undone.' using errcode = 'restrict_violation'; end if;
  if d.user_id <> auth.uid() and not public.is_admin() then raise exception 'Only the person who filed it or an Admin can undo it.' using errcode = 'insufficient_privilege'; end if;
  if d.created_at < now() - interval '15 minutes' then raise exception 'Undo is open for 15 minutes. Move or remove the file on the booking.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if d.place = 'purchase' then perform public.purchase_doc_remove(d.row_id);
  elsif d.place = 'ff' then
    for r in select l.before, l.after from public.bl_sync_log l join public.bl_checks c on c.id in (l.hbl_check_id, l.mbl_check_id) where l.ff_shipment_id = d.ff_shipment_id and l.created_at >= d.created_at and c.doc_file_id = d.row_id loop
      for k in select key from jsonb_each(r.after) a where exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'ff_shipments' and c.column_name = a.key) loop
        execute format('update public.ff_shipments x set %1$I = (jsonb_populate_record(null::public.ff_shipments, $2)).%1$I where id = $1 and %1$I is not distinct from (jsonb_populate_record(null::public.ff_shipments, $3)).%1$I', k) using d.ff_shipment_id, r.before, r.after; get diagnostics n = row_count; if n > 0 then v_back := v_back || k; end if;
      end loop;
    end loop;
    perform set_config('app.key_change', '1', true);
    update public.ff_doc_files set deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = coalesce(v_me, 'Staff'), delete_reason = 'Doc Drop, undone' where id = d.row_id and deleted_at is null;
    perform set_config('app.key_change', '', true);
  else
    for r in select before, after from public.nv_bl_fills where booking_id = d.booking_id and document_id = d.row_id loop
      for k in select key from jsonb_each(r.after) a where exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'bookings' and c.column_name = a.key) loop
        execute format('update public.bookings x set %1$I = (jsonb_populate_record(null::public.bookings, $2)).%1$I where id = $1 and %1$I is not distinct from (jsonb_populate_record(null::public.bookings, $3)).%1$I', k) using d.booking_id, r.before, r.after; get diagnostics n = row_count; if n > 0 then v_back := v_back || k; end if;
      end loop;
    end loop;
    perform set_config('app.file_move', '1', true);
    update public.booking_documents set removed_at = now(), removed_by = auth.uid(), removed_by_name = coalesce(v_me, 'Staff'), remove_reason = 'Doc Drop, undone' where id = d.row_id and removed_at is null;
    perform set_config('app.file_move', '', true);
  end if;
  update public.doc_drops set undone_at = now(), undone_by_name = coalesce(v_me, 'Staff') where id = d.id;
  return jsonb_build_object('emptied', to_jsonb(v_back));
end $$;
revoke all on function public.doc_drop_undo(uuid) from public, anon;
grant execute on function public.doc_drop_undo(uuid) to authenticated;

insert into public._functions_before (migration, signature, body) values (4001, '(done)', 'select 1');
notify pgrst, 'reload schema';
