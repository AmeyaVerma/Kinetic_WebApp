-- A second run stops here and changes nothing; 3675_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3675 and signature = '(done)') then raise exception '3675 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3675 NVOCC files at Kinetic (D13, M25, S28): move a paper filed in the wrong place, take one off with a reason, and put it back. Switch: file_rules.
-- Until now anyone with the documents right could delete a row of booking_documents for good. Now a row is only marked removed: with the name, the time and the reason. An issued House BL, CRO or
-- DO, surrender proof and invoice papers are never moved or removed, by anyone. Other companies have no such screen and keep their rules.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

alter table public.booking_documents add column if not exists removed_at timestamptz, add column if not exists removed_by uuid, add column if not exists removed_by_name text, add column if not exists remove_reason text,
  add column if not exists moved jsonb;
drop policy if exists "removed files are out of the lists" on public.booking_documents;
create policy "removed files are out of the lists" on public.booking_documents as restrictive for select using (removed_at is null);

-- Why this file may never leave its place; null when it may. The one table of the rule for NVOCC. A House BL whose name says draft is not an issued one.
create or replace function public._nv_doc_never(p_type text, p_path text) returns text language sql immutable set search_path to 'public' as $$
  select case
    when upper(p_type) in ('BL', 'HBL', 'HOUSE_BL') and coalesce(p_path, '') !~* '(^|[^a-z])(draft|dft)([^a-z]|$)' then 'An issued House BL is never moved or removed.'
    when upper(p_type) in ('CRO', 'DO', 'DELIVERY_ORDER') then 'An issued ' || case when upper(p_type) = 'CRO' then 'CRO' else 'DO' end || ' is never moved or removed.'
    when p_type ~* 'surrender|OBL scan|release copy' then 'The proof of how a BL was let go is never moved or removed.'
    when p_type ~* 'TDS|payment' or p_type ~* 'invoice' and p_type !~* 'commercial' then 'Invoice papers are never moved or removed.' end $$;

create or replace function public.tg_booking_document_kept() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or pg_trigger_depth() > 1 or not public._kl_feature(old.tenant_id, 'file_rules') or coalesce(current_setting('app.file_move', true), '') = '1' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'DELETE' then raise exception 'A file is not deleted. Remove it with a reason, so that it can be put back.' using errcode = 'insufficient_privilege'; end if;
  if (new.doc_type, new.booking_id, new.tenant_id, new.storage_path, new.removed_at, new.remove_reason, new.moved) is distinct from (old.doc_type, old.booking_id, old.tenant_id, old.storage_path, old.removed_at, old.remove_reason, old.moved)
    then raise exception 'Move or remove a file from the list of documents, with a reason.' using errcode = 'insufficient_privilege'; end if;
  return new;
end $$;
drop trigger if exists a_booking_document_kept on public.booking_documents;
create trigger a_booking_document_kept before update or delete on public.booking_documents for each row execute function public.tg_booking_document_kept();

-- The file itself, in the store: a paper that is filed on a booking, also one under Removed, is not deleted or overwritten there either. A file that was uploaded a moment ago and is filed nowhere
-- may go: the screens clean up after themselves when the filing failed.
create or replace function public._nv_file_kept(p_name text, p_at timestamptz) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.bookings b where b.id = public.try_uuid(split_part(p_name, '/', 1)) and public._kl_feature(b.tenant_id, 'file_rules'))
     and (coalesce(p_at, '-infinity') < now() - interval '1 hour' or exists (select 1 from public.booking_documents d where d.storage_path = p_name)) $$;
drop policy if exists "nvocc papers are kept" on storage.objects;
create policy "nvocc papers are kept" on storage.objects as restrictive for delete to authenticated using (bucket_id <> 'booking-documents' or not public._nv_file_kept(name, created_at));
drop policy if exists "nvocc papers are not replaced" on storage.objects;
create policy "nvocc papers are not replaced" on storage.objects as restrictive for update to authenticated using (bucket_id <> 'booking-documents' or not public._nv_file_kept(name, created_at));

create or replace function public._nv_doc_mine(p_id uuid, p_removed boolean) returns public.booking_documents language plpgsql stable security definer set search_path to 'public' as $$
declare d public.booking_documents%rowtype;
begin
  select * into d from public.booking_documents where id = p_id and tenant_id = public.auth_tenant_id() and (removed_at is not null) = p_removed;
  if not found or not public._kl_feature(d.tenant_id, 'file_rules') then raise exception 'That document does not exist.' using errcode = 'no_data_found'; end if;
  if not (public.is_staff() and public.can_write_documents()) then raise exception 'You do not have access to change documents. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  return d;
end $$;

create or replace function public.nv_doc_remove(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare d public.booking_documents%rowtype := public._nv_doc_mine(p_id, false);
begin
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why this file is removed.' using errcode = 'restrict_violation'; end if;
  if public._nv_doc_never(d.doc_type, d.storage_path) is not null then raise exception '%', public._nv_doc_never(d.doc_type, d.storage_path) using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.file_move', '1', true);
  update public.booking_documents set removed_at = now(), removed_by = auth.uid(), removed_by_name = coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), remove_reason = trim(p_reason) where id = d.id;
  perform set_config('app.file_move', '', true);
end $$;

create or replace function public.nv_doc_restore(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare d public.booking_documents%rowtype := public._nv_doc_mine(p_id, true);
begin
  perform set_config('app.file_move', '1', true);
  update public.booking_documents set removed_at = null, removed_by = null, removed_by_name = null, remove_reason = null where id = d.id;
  perform set_config('app.file_move', '', true);
end $$;

create or replace function public.nv_docs_removed(p_booking uuid) returns table(id uuid, doc_type text, storage_path text, uploaded_by text, removed_at timestamptz, removed_by text, reason text)
language sql stable security definer set search_path to 'public' as $$
  select d.id, d.doc_type, d.storage_path, d.uploaded_by, d.removed_at, d.removed_by_name, d.remove_reason from public.booking_documents d
   where d.booking_id = p_booking and d.tenant_id = public.auth_tenant_id() and d.removed_at is not null and public._kl_feature(d.tenant_id, 'file_rules') and public.is_staff() and public.can_read_nvocc()
   order by d.removed_at desc limit 200 $$;

-- A document made here keeps who made it as an id, and people's names are for Admins only: this gives the names of the makers of one booking's documents.
create or replace function public.nv_doc_makers(p_booking uuid) returns table(id uuid, name text) language sql stable security definer set search_path to 'public' as $$
  select distinct p.id, p.name from public.document_versions v join public.profiles p on p.id = v.generated_by where v.booking_id = p_booking and v.tenant_id = public.auth_tenant_id() and public.is_staff() and public.can_read_nvocc() $$;

-- The places a file can be moved to. An invoice paper goes in from its invoice, a CRO and a surrender proof from their own steps, so those are not here.
create or replace function public._nv_doc_places() returns text[] language sql immutable set search_path to 'public' as $$
  select array['Master BL', 'BL', 'SI', 'VGM', 'CLP', 'Shipping Bill', 'SOB', 'Offloading Letter', 'DO', 'CAN', 'Commercial Invoice + Packing List', 'Certificate of Origin', 'MSDS', 'Non-Haz Declaration'] $$;
create or replace function public.nv_doc_move(p_id uuid, p_type text, p_reason text default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare d public.booking_documents%rowtype := public._nv_doc_mine(p_id, false);
begin
  if d.doc_type = p_type then return; end if;
  if public._nv_doc_never(d.doc_type, d.storage_path) is not null then raise exception '%', public._nv_doc_never(d.doc_type, d.storage_path) using errcode = 'insufficient_privilege'; end if;
  if not coalesce(p_type = any (public._nv_doc_places()), false) then raise exception 'This file cannot be moved to that document.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.file_move', '1', true);
  update public.booking_documents set doc_type = p_type, moved = coalesce(moved, '[]'::jsonb) || jsonb_build_object('from', d.doc_type, 'by', (select name from public.profiles where id = auth.uid()), 'at', now(), 'why', nullif(trim(p_reason), '')) where id = d.id;
  perform set_config('app.file_move', '', true);
end $$;
do $c$ declare f text; begin
  foreach f in array array['_nv_file_kept(text,timestamptz)', 'nv_doc_makers(uuid)', 'nv_doc_remove(uuid,text)', 'nv_doc_restore(uuid)', 'nv_docs_removed(uuid)', 'nv_doc_move(uuid,text,text)'] loop execute format('revoke all on function public.%s from public, anon', f); execute format('grant execute on function public.%s to authenticated', f); end loop;
  foreach f in array array['_nv_doc_mine(uuid,boolean)', '_nv_doc_never(text,text)', '_nv_doc_places()', 'tg_booking_document_kept()'] loop execute format('revoke all on function public.%s from public, anon, authenticated', f); end loop; end $c$;
select pg_temp.swap(3675, 'public._kl_docs_missing(uuid,uuid)', $a$where d.booking_id = p_booking and (d.storage_path$a$, $b$where d.booking_id = p_booking and d.removed_at is null and (d.storage_path$b$);
select pg_temp.swap(3675, 'public.portal_booking_document_file(uuid)', 'where d.id = p_doc', 'where d.id = p_doc and d.removed_at is null');
select pg_temp.swap(3675, 'public.portal_my_documents()', 'where public.portal_kind() is not null', 'where public.portal_kind() is not null and d.removed_at is null');

insert into public._functions_before (migration, signature, body) values (3675, '(done)', 'select 1');
notify pgrst, 'reload schema';
