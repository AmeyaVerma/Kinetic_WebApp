-- 4066 (kr/118, siddharth, 30 Dec 2026: "add an option to remove tds declaration" and "make sure the TDS FORMAT is checked agaisnt the invoice data always"). RKS and Kinetic.
-- 1. remove_tds_letter: a TDS declaration uploaded by mistake is taken off with a reason, by Accounts, an Admin, or the person who uploaded it; after a booking is closed only by an Admin.
--    The file is kept. The invoice then shows its declaration as not received again, and the 3-day rule counts again. A paid invoice stays paid.
-- 2. A removed file of a Kinetic NVOCC booking no longer counts as received.
-- 3. A TDS certificate (Form 16A) must also show the TDS or the net amount of an invoice here, and its dates must be readable. The declaration format was already compared field by field.
-- After 4056. Undo: 4066_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $once$ begin
  if exists (select 1 from public._functions_before where migration = 4066) then raise exception '4066 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4056) then raise exception 'Run 4056 first. Nothing was changed.'; end if;
end $once$;
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4066, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create table public.tds_letters_removed (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), src text not null check (src in ('ff', 'nv', 'inv')), row_id uuid not null,
  letter jsonb not null, reason text not null, removed_by uuid not null, removed_by_name text, removed_at timestamptz not null default now());
alter table public.tds_letters_removed enable row level security;
revoke all on public.tds_letters_removed from public, anon, authenticated;

-- every declaration that is in on a booking (or on an invoice with no booking), and whether the caller may take it off
create function public._tds_letters_held(p_tenant uuid, p_ff uuid, p_booking uuid, p_invoice uuid)
returns table (src text, id uuid, name text, path text, at timestamptz, by_name text, can_remove boolean) language sql stable security definer set search_path = '' as $f$
  select 'ff', d.id, d.file_name, d.storage_path, d.uploaded_at, d.uploaded_by_name,
         public.is_staff() and (public.auth_role() = 'admin' or not public.ff_booking_locked(d.ff_shipment_id) and (public._accounts_or_admin() or d.uploaded_by = auth.uid()))
    from public.ff_doc_files d where d.tenant_id = p_tenant and d.ff_shipment_id = p_ff and d.slot = 'TDS_LETTER' and d.deleted_at is null
  union all
  select 'nv', d.id, 'TDS declaration', d.storage_path, d.uploaded_at, d.uploaded_by,
         public.is_staff() and (public._accounts_or_admin() or public.can_write_documents() and d.uploaded_by = (select p.name from public.profiles p where p.id = auth.uid()))
    from public.booking_documents d where d.tenant_id = p_tenant and d.booking_id = p_booking and d.doc_type = 'TDS_LETTER' and d.removed_at is null
  union all
  select 'inv', i.id, i.tds_letter ->> 'name', i.tds_letter ->> 'path', (i.tds_letter ->> 'at')::timestamptz, i.tds_letter ->> 'by', public.is_staff() and public._accounts_or_admin()
    from public.invoices i where i.tenant_id = p_tenant and (i.booking_id = p_booking or i.id = p_invoice) and i.ff_shipment_id is null and i.tds_letter is not null and i.deleted_at is null $f$;

create function public.remove_tds_letter(p_src text, p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $f$
declare v_t uuid := public.auth_tenant_id(); v_ff uuid; v_bk uuid; h record; v_me text; v_key text := coalesce(current_setting('app.key_change', true), '');
begin
  if auth.uid() is null or v_t is null or not public.is_staff() or not public._tds_scan_on(v_t) then raise exception 'You do not have access to remove a TDS declaration.' using errcode = 'insufficient_privilege'; end if;
  if p_src = 'ff' then select d.ff_shipment_id into v_ff from public.ff_doc_files d where d.id = p_id and d.tenant_id = v_t for update;
  elsif p_src = 'nv' then select d.booking_id into v_bk from public.booking_documents d where d.id = p_id and d.tenant_id = v_t for update;
  elsif p_src = 'inv' then perform 1 from public.invoices i where i.id = p_id and i.tenant_id = v_t for update; end if;
  select * into h from public._tds_letters_held(v_t, v_ff, v_bk, case when p_src = 'inv' then p_id end) x where x.src = p_src and x.id = p_id;
  if not found then raise exception 'That TDS declaration is not there any more. Reload the page.' using errcode = 'no_data_found'; end if;
  if not h.can_remove then raise exception 'Only Accounts, an Admin, or the person who uploaded it can remove a TDS declaration; on a closed booking only an Admin.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why this TDS declaration is removed.' using errcode = 'check_violation'; end if;
  select coalesce(p.name, 'Staff') into v_me from public.profiles p where p.id = auth.uid();
  insert into public.tds_letters_removed (tenant_id, src, row_id, letter, reason, removed_by, removed_by_name)
  values (v_t, p_src, p_id, jsonb_build_object('name', h.name, 'path', h.path, 'at', h.at, 'by', h.by_name), btrim(p_reason), auth.uid(), v_me);
  if p_src = 'ff' then
    perform set_config('app.key_change', '1', true);
    update public.ff_doc_files set deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = v_me, delete_reason = btrim(p_reason) where id = p_id;
    perform set_config('app.key_change', v_key, true);
  elsif p_src = 'nv' then
    perform set_config('app.file_move', '1', true);
    update public.booking_documents set removed_at = now(), removed_by = auth.uid(), removed_by_name = v_me, remove_reason = btrim(p_reason) where id = p_id;
    perform set_config('app.file_move', '', true);
  else update public.invoices set tds_letter = null where id = p_id; end if;
end $f$;
revoke all on function public._tds_letters_held(uuid, uuid, uuid, uuid), public.remove_tds_letter(text, uuid, text) from public, anon, authenticated;
grant execute on function public.remove_tds_letter(text, uuid, text) to authenticated;

select pg_temp.swap('public._tds_letter_in(uuid,uuid,uuid)', $o$d.doc_type = 'TDS_LETTER')$o$, $n$d.doc_type = 'TDS_LETTER' and d.removed_at is null)$n$);
select pg_temp.swap('public._tds_invoice_in(uuid)', $o$d.doc_type = 'TDS_LETTER')$o$, $n$d.doc_type = 'TDS_LETTER' and d.removed_at is null)$n$);
select pg_temp.swap('public.tds_letter_status(uuid,uuid)', $o$d.doc_type = 'TDS_LETTER' order$o$, $n$d.doc_type = 'TDS_LETTER' and d.removed_at is null order$n$);
select pg_temp.swap('public.tds_letter_status(uuid,uuid)', $o$'receipts', v_rows)$o$, $n$'receipts', v_rows,
    'letters', (select coalesce(jsonb_agg(jsonb_build_object('src', x.src, 'id', x.id, 'name', x.name, 'path', x.path, 'at', x.at, 'by', x.by_name, 'can', x.can_remove) order by x.at desc), '[]'::jsonb) from public._tds_letters_held(v_t, p_ff, p_booking, null) x))$n$);

-- the certificate against the invoices: readable dates, and the TDS or net amount of an invoice here (or of all of them together) printed on it
select pg_temp.swap('public._tds_letter_against(text,text,uuid,uuid,uuid,uuid,uuid)', 'ids uuid[]; nos text;', 'ids uuid[]; v_hit uuid[]; nos text;');
select pg_temp.swap('public._tds_letter_against(text,text,uuid,uuid,uuid,uuid,uuid)', $o$    return jsonb_build_object('ok', true, 'for', to_jsonb(coalesce(ids, '{}')), 'read', jsonb_build_object('from', v_from, 'to', v_to));$o$, $n$    if v_from is null then return jsonb_build_object('ok', false, 'kind', 'mismatch', 'why', 'The period on this TDS certificate could not be read, so it cannot be compared with the invoice. Upload the PDF from the tax site, or a clearer one.'); end if;
    if ids is null then return jsonb_build_object('ok', false, 'kind', 'mismatch', 'why', 'No TDS is entered on an invoice here for the dates of this TDS certificate. Enter the payment with its TDS first.'); end if;
    select array_agg(replace(g.n[1], ',', '')::numeric) into r_tds from regexp_matches(t, '([0-9][0-9,]*[.][0-9]{2})(?![0-9])', 'g') g(n);
    select sum(x.tds), sum(x.net), array_agg(x.id) filter (where public._tds_near(r_tds, x.tds, 2) or public._tds_near(r_tds, x.net, 2)) into tds, net, v_hit from (
      select i.id, i.subtotal net, (select sum(r.tds_amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0 and r.received_on between v_from and v_to) tds
        from public.invoices i where i.id = any (ids)) x;
    if not (public._tds_near(r_tds, tds, 2) or public._tds_near(r_tds, net, 2)) then ids := v_hit; end if; -- one total for all of them, or only those printed on it
    if ids is null then
      return jsonb_build_object('ok', false, 'kind', 'mismatch', 'why', 'The amounts on this TDS certificate do not match invoice ' || nos || ': neither its TDS nor its net amount is on it.'); end if;
    return jsonb_build_object('ok', true, 'for', to_jsonb(ids), 'read', jsonb_build_object('from', v_from, 'to', v_to));$n$);


insert into public._functions_before (migration, signature, body) values (4066, '(done)', 'select 1');
notify pgrst, 'reload schema';
