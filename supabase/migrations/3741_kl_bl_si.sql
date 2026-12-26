-- A second run stops here and changes nothing; 3741_undo.sql opens it again. Run as one transaction, after 3740.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3741 and signature = '(done)') then raise exception '3741 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* U2 (the owner, 26 Dec 2026: "user can put up a si draft recvd from the customer and compare it side by side when making a bl"). Kinetic NVOCC only, behind the switch bl_si_compare.
   The files are the booking's own: booking_documents of the type SI, and what a customer sent through the portal as a Shipping instruction. Nothing is copied; a file that is moved or removed is gone here too. Kept here:
   1. kl_si_for: which House BL a file is for, when the booking has more than one. No row = for all BLs of the booking.
   2. kl_si_reads: what the reader found in a file, once per file and reader, so that everybody compares with the same reading.
   3. kl_si_marks: "Correct as it is" on one box of one BL, with both texts as they stood. It counts only while both still say the same, so it comes back by itself when either side changes. */
create table if not exists public.kl_si_for (file_id uuid primary key, tenant_id uuid not null, bl_id uuid not null references public.bls(id) on delete cascade, set_by uuid, set_at timestamptz not null default now());
create table if not exists public.kl_si_reads (file_id uuid not null, reader int not null, tenant_id uuid not null, read jsonb not null, method text not null check (method in ('text', 'ocr')), read_by uuid, read_at timestamptz not null default now(), primary key (file_id, reader));
create table if not exists public.kl_si_marks (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, bl_id uuid not null references public.bls(id) on delete cascade, box text not null, si_text text not null, bl_text text not null, word text not null, by_id uuid, by_name text, at timestamptz not null default clock_timestamp());
create index if not exists kl_si_marks_bl on public.kl_si_marks (bl_id, box, at desc);
alter table public.kl_si_for enable row level security; alter table public.kl_si_reads enable row level security; alter table public.kl_si_marks enable row level security;
revoke all on public.kl_si_for, public.kl_si_reads, public.kl_si_marks from public, anon, authenticated;

-- every SI of one booking, newest first. A rejected portal file does not count.
create or replace function public._kl_si_files(p_booking uuid) returns table (file_id uuid, source text, path text, name text, by_name text, at timestamptz, bl_id uuid) language sql stable security definer set search_path to 'public' as $$
  select f.*, k.bl_id from (
    select d.id, 'staff', d.storage_path, regexp_replace(regexp_replace(d.storage_path, '^.*/', ''), '^\d{10,}_', ''), coalesce(d.uploaded_by, 'Staff'), d.uploaded_at from public.booking_documents d where d.booking_id = p_booking and d.doc_type = 'SI' and d.storage_path is not null and d.removed_at is null
    union all select u.id, 'customer', u.file_path, u.file_name, coalesce(u.uploader_name, 'Customer'), u.created_at from public.customer_uploads u where u.booking_id = p_booking and u.doc_type in ('shipping_instruction', 'SI') and u.status <> 'Rejected') f (id, source, path, name, by_name, at)
  left join public.kl_si_for k on k.file_id = f.id order by f.at desc nulls last, f.id $$;
revoke all on function public._kl_si_files(uuid) from public, anon, authenticated;

create or replace function public.kl_si_list(p_booking uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('files', coalesce((select jsonb_agg(jsonb_build_object('id', f.file_id, 'source', f.source, 'path', f.path, 'name', f.name, 'by', f.by_name, 'at', f.at, 'bl_id', f.bl_id,
        'read', r.read, 'reader', r.reader, 'method', r.method) order by f.at desc nulls last, f.file_id) from public._kl_si_files(b.id) f left join lateral (select * from public.kl_si_reads x where x.file_id = f.file_id order by x.reader desc limit 1) r on true), '[]'),
      'marks', coalesce((select jsonb_agg(jsonb_build_object('bl_id', m.bl_id, 'box', m.box, 'si', m.si_text, 'bl', m.bl_text, 'word', m.word, 'by', m.by_name, 'at', m.at) order by m.at desc)
        from public.kl_si_marks m join public.bls l on l.id = m.bl_id where l.booking_id = b.id), '[]'))
    from public.bookings b where b.id = p_booking and b.tenant_id = public._kl_bl_screen('bl_si_compare') and b.module = 'nvocc' $$;
revoke all on function public.kl_si_list(uuid) from public, anon; grant execute on function public.kl_si_list(uuid) to authenticated;

-- the booking of a file this person may work on, or an error in words
create or replace function public._kl_si_mine(p_file uuid) returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v uuid;
begin
  select b.id into v from public.bookings b where b.tenant_id = public._kl_bl_screen('bl_si_compare') and b.id = coalesce((select d.booking_id from public.booking_documents d where d.id = p_file), (select u.booking_id from public.customer_uploads u where u.id = p_file));
  if v is null or not exists (select 1 from public._kl_si_files(v) f where f.file_id = p_file) then raise exception 'That SI does not exist.' using errcode = 'no_data_found'; end if;
  return v;
end $$;
revoke all on function public._kl_si_mine(uuid) from public, anon, authenticated;

-- p_bl null = for all BLs of the booking
create or replace function public.kl_si_belongs(p_file uuid, p_bl uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare v uuid := public._kl_si_mine(p_file);
begin
  if not public.can_write_documents() then raise exception 'You do not have access to BLs. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  if p_bl is null then delete from public.kl_si_for where file_id = p_file; return; end if;
  if not exists (select 1 from public.bls l where l.id = p_bl and l.booking_id = v and l.role = 'House' and l.status <> 'Cancelled') then raise exception 'That BL is not on this booking.' using errcode = 'no_data_found'; end if;
  insert into public.kl_si_for (file_id, tenant_id, bl_id, set_by) values (p_file, public.auth_tenant_id(), p_bl, auth.uid()) on conflict (file_id) do update set bl_id = excluded.bl_id, set_by = excluded.set_by, set_at = now();
end $$;
revoke all on function public.kl_si_belongs(uuid, uuid) from public, anon; grant execute on function public.kl_si_belongs(uuid, uuid) to authenticated;

-- the first reading of a file by one reader stays: it is a fact about the file, not about the person who opened it
create or replace function public.kl_si_read_save(p_file uuid, p_reader int, p_read jsonb, p_method text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform public._kl_si_mine(p_file);
  if not public.can_write_documents() then raise exception 'You do not have access to BLs. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  if jsonb_typeof(p_read) is distinct from 'object' or length(p_read::text) > 300000 or p_reader is null or p_reader not between 1 and 100000 then raise exception 'That reading is not an SI.' using errcode = 'check_violation'; end if;
  insert into public.kl_si_reads (file_id, reader, tenant_id, read, method, read_by) values (p_file, p_reader, public.auth_tenant_id(), p_read, case when p_method = 'ocr' then 'ocr' else 'text' end, auth.uid()) on conflict do nothing;
end $$;
revoke all on function public.kl_si_read_save(uuid, int, jsonb, text) from public, anon; grant execute on function public.kl_si_read_save(uuid, int, jsonb, text) to authenticated;

-- "Correct as it is", with a short word. Only while the BL is a draft.
create or replace function public.kl_si_mark(p_bl uuid, p_box text, p_si text, p_bl_text text, p_word text) returns void language plpgsql security definer set search_path to 'public' as $$
declare l public.bls%rowtype; v_me text;
begin
  if public._kl_bl_screen('bl_si_compare') is null or not public.can_write_documents() then raise exception 'You do not have access to BLs. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.bls where id = p_bl and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That BL does not exist.' using errcode = 'no_data_found'; end if;
  if l.status <> 'Draft' then raise exception 'BL % is %, so nothing on it is marked any more.', l.bl_number, lower(l.status) using errcode = 'restrict_violation'; end if;
  if length(trim(coalesce(p_word, ''))) < 2 then raise exception 'Write a short word why it is correct.' using errcode = 'check_violation'; end if;
  if coalesce(p_box, '') !~ '^[a-z]{2,20}(:[A-Z0-9]{1,20})?$' or p_si is null or p_bl_text is null or length(p_si) > 20000 or length(p_bl_text) > 20000 then raise exception 'This box could not be marked.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.kl_si_marks (tenant_id, bl_id, box, si_text, bl_text, word, by_id, by_name) values (l.tenant_id, p_bl, p_box, p_si, p_bl_text, left(trim(p_word), 200), auth.uid(), coalesce(v_me, 'Staff'));
end $$;
revoke all on function public.kl_si_mark(uuid, text, text, text, text) from public, anon; grant execute on function public.kl_si_mark(uuid, text, text, text, text) to authenticated;

insert into public._functions_before (migration, signature, body) values (3741, '(done)', 'select 1');
notify pgrst, 'reload schema';
