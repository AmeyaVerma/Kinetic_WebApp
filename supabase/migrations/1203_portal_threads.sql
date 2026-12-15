-- 1203 Requests and messages for every portal (docs/PORTAL_PLAN.md, phase 5; pack screens R08, KC10, KA11).
--
-- A portal login (RKS customer, Kinetic customer or Kinetic agent) asks its company anything, about one of its own
-- shipments or bookings or in general, and reads the replies. One thread per question, Open or Closed. Up to 5 files
-- can go with a message. Staff notes (internal = true) and their files never reach the portal.
--   * The portal reaches the tables only through the security-definer functions below, which check portal_owns_thread():
--     a portal login of a kind the company runs (tenants.portal_kinds, 1200), and its own party (customers) or its own
--     agent (agents; an agent login has no party, only portal_accounts.agent_id).
--   * Staff of the company read through row-level security and write through staff_portal_reply().
--   * Files live in the private bucket "portal-request-files" under <company id>/requests/<thread id>/... (portal and
--     staff replies) or <company id>/requests-internal/<thread id>/... (staff notes, staff only).
--   * Who may write: portal_role_can('requests') from 1204 (Viewer and Gate moves cannot). The check runs inside the
--     functions when they are called, so this file applies before 1204, but apply both before the portal uses them.
-- The reply email and the bell for the portal login come from 1207.
-- Needs 1200, 1201 (rks_portal_shipments) and 1204. Apply on a Supabase branch first and run 1203_proof.sql.

-- Who is asking ---------------------------------------------------------------------------------------------------------
create or replace function public.portal_me_party() returns uuid
language sql stable security definer set search_path to 'public' as $function$
  select case
    when public.portal_kind() is not null
     and exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and public.portal_kind() = any (t.portal_kinds))
    then public.portal_party_id()
  end
$function$;
revoke all on function public.portal_me_party() from public, anon, authenticated;

-- The agent a Kinetic agent login works for (null for customers). Agent logins carry agent_id, never party_id.
create or replace function public.portal_me_agent() returns uuid
language sql stable security definer set search_path to 'public' as $function$
  select case
    when public.portal_kind() = 'agent'
     and exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and 'agent' = any (t.portal_kinds))
    then public.portal_agent_id()
  end
$function$;
revoke all on function public.portal_me_agent() from public, anon, authenticated;

-- Tables ----------------------------------------------------------------------------------------------------------------
create table if not exists public.portal_threads (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id),
  party_id       uuid references public.parties(id),
  agent_id       uuid references public.agents(id),
  portal_kind    text not null default 'customer' check (portal_kind in ('customer', 'agent')),
  ff_shipment_id uuid references public.ff_shipments(id),
  booking_id     uuid references public.bookings(id),
  topic          text not null check (length(btrim(topic)) between 2 and 120),
  status         text not null default 'Open' check (status in ('Open', 'Closed')),
  created_by     uuid not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (ff_shipment_id is null or booking_id is null),
  check ((portal_kind = 'customer' and party_id is not null and agent_id is null)
      or (portal_kind = 'agent' and agent_id is not null and party_id is null))
);
create index if not exists portal_threads_party_idx on public.portal_threads (tenant_id, party_id, updated_at desc);
create index if not exists portal_threads_agent_idx on public.portal_threads (tenant_id, agent_id, updated_at desc) where agent_id is not null;

-- Is this thread the signed-in portal login's own? Customers match on party, agents on agent.
create or replace function public.portal_owns_thread(p_party uuid, p_agent uuid, p_kind text) returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select coalesce(p_kind = public.portal_kind() and case p_kind
    when 'customer' then p_party = public.portal_me_party()
    when 'agent' then p_agent = public.portal_me_agent()
    else false end, false)
$function$;
revoke all on function public.portal_owns_thread(uuid, uuid, text) from public, anon, authenticated;

create table if not exists public.portal_thread_messages (
  id          uuid primary key default gen_random_uuid(),
  thread_id   uuid not null references public.portal_threads(id) on delete cascade,
  tenant_id   uuid not null references public.tenants(id),
  author_user uuid not null,
  author_name text,
  from_portal boolean not null default false,
  internal    boolean not null default false,
  body        text not null check (length(btrim(body)) between 1 and 4000),
  files       jsonb not null default '[]'::jsonb check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 5),
  created_at  timestamptz not null default now(),
  check (not (from_portal and internal))
);
create index if not exists portal_thread_messages_thread_idx on public.portal_thread_messages (thread_id, created_at);

alter table public.portal_threads enable row level security;
alter table public.portal_thread_messages enable row level security;

drop policy if exists "staff read portal threads" on public.portal_threads;
create policy "staff read portal threads" on public.portal_threads for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.is_staff());
drop policy if exists "staff update portal threads" on public.portal_threads;
create policy "staff update portal threads" on public.portal_threads for update to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.is_staff())
  with check (tenant_id = (select public.auth_tenant_id()));

drop policy if exists "staff read portal thread messages" on public.portal_thread_messages;
create policy "staff read portal thread messages" on public.portal_thread_messages for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.is_staff());
-- No insert policy: staff write through staff_portal_reply() below, which checks the files.

-- Files -----------------------------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('portal-request-files', 'portal-request-files', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/webp',
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel',
              'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types, public = false;

-- The thread table is staff-only under row-level security, so the storage policies ask these two definer functions.
-- A portal login may add a file under a thread of its own party, or under a new thread id nobody uses yet (the thread
-- is then made by portal_new_thread with that id). It reads files only under threads of its own party.
create or replace function public.portal_thread_folder_mine(p_folder text, p_or_new boolean) returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select (public.portal_me_party() is not null or public.portal_me_agent() is not null) and (
    exists (select 1 from public.portal_threads t where t.id::text = p_folder and t.tenant_id = public.auth_tenant_id()
              and public.portal_owns_thread(t.party_id, t.agent_id, t.portal_kind))
    or (p_or_new and p_folder ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and not exists (select 1 from public.portal_threads t where t.id::text = p_folder)))
$function$;
revoke all on function public.portal_thread_folder_mine(text, boolean) from public, anon;
grant execute on function public.portal_thread_folder_mine(text, boolean) to authenticated;

drop policy if exists "portal-request-files portal insert" on storage.objects;
create policy "portal-request-files portal insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'portal-request-files'
    and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text
    and (storage.foldername(name))[2] = 'requests'
    and public.portal_thread_folder_mine((storage.foldername(name))[3], true)
  );
drop policy if exists "portal-request-files portal read" on storage.objects;
create policy "portal-request-files portal read" on storage.objects for select to authenticated
  using (
    bucket_id = 'portal-request-files'
    and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text
    and (storage.foldername(name))[2] = 'requests'
    and public.portal_thread_folder_mine((storage.foldername(name))[3], false)
  );
drop policy if exists "portal-request-files staff read" on storage.objects;
create policy "portal-request-files staff read" on storage.objects for select to authenticated
  using (bucket_id = 'portal-request-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and public.is_staff());
drop policy if exists "portal-request-files staff insert" on storage.objects;
create policy "portal-request-files staff insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'portal-request-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and public.is_staff()
              and (storage.foldername(name))[2] in ('requests', 'requests-internal'));

-- Checks the files of one message: under that thread's folder, uploaded, at most 5. Returns the cleaned list.
create or replace function public.portal_thread_files(p_thread uuid, p_files jsonb, p_internal boolean default false) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare f jsonb; v_out jsonb := '[]'::jsonb; v_prefix text;
begin
  if p_files is null or p_files = 'null'::jsonb then return v_out; end if;
  if jsonb_typeof(p_files) <> 'array' then raise exception 'Files must be a list.' using errcode = 'invalid_parameter_value'; end if;
  if jsonb_array_length(p_files) > 5 then raise exception 'Attach up to 5 files to one message.' using errcode = 'restrict_violation'; end if;
  v_prefix := public.auth_tenant_id()::text || '/' || case when p_internal then 'requests-internal' else 'requests' end || '/' || p_thread::text || '/';
  for f in select * from jsonb_array_elements(p_files) loop
    if left(coalesce(f ->> 'path', ''), length(v_prefix)) <> v_prefix then raise exception 'A file is not stored under this request.' using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'portal-request-files' and o.name = f ->> 'path') then
      raise exception 'A file did not finish uploading. Attach it again.' using errcode = 'no_data_found';
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object('path', f ->> 'path', 'name', left(coalesce(nullif(btrim(f ->> 'name'), ''), 'file'), 200),
                                                           'type', left(coalesce(f ->> 'type', ''), 100), 'size', nullif(f ->> 'size', '')::bigint));
  end loop;
  return v_out;
end $function$;
revoke all on function public.portal_thread_files(uuid, jsonb, boolean) from public, anon, authenticated;

-- Portal reads --------------------------------------------------------------------------------------------------------
create or replace function public.portal_threads_list()
returns table (id uuid, topic text, status text, booking_ref text, updated_at timestamptz, last_from_portal boolean, messages integer)
language sql stable security definer set search_path to 'public' as $function$
  select t.id, t.topic, t.status, coalesce(s.ref, b.booking_ref), t.updated_at,
         (select m.from_portal from public.portal_thread_messages m where m.thread_id = t.id and not m.internal order by m.created_at desc limit 1),
         (select count(*)::int from public.portal_thread_messages m where m.thread_id = t.id and not m.internal)
    from public.portal_threads t
    left join public.ff_shipments s on s.id = t.ff_shipment_id
    left join public.bookings b on b.id = t.booking_id
   where t.tenant_id = public.auth_tenant_id() and public.portal_owns_thread(t.party_id, t.agent_id, t.portal_kind)
   order by t.updated_at desc
$function$;
revoke all on function public.portal_threads_list() from public, anon;
grant execute on function public.portal_threads_list() to authenticated;

create or replace function public.portal_thread_messages_list(p_thread uuid)
returns table (id uuid, from_portal boolean, author_name text, body text, files jsonb, created_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select m.id, m.from_portal, case when m.from_portal then m.author_name else coalesce(tn.name, 'Support') end, m.body, m.files, m.created_at
    from public.portal_thread_messages m
    join public.portal_threads t on t.id = m.thread_id
    left join public.tenants tn on tn.id = t.tenant_id
   where m.thread_id = p_thread and not m.internal
     and t.tenant_id = public.auth_tenant_id() and public.portal_owns_thread(t.party_id, t.agent_id, t.portal_kind)
   order by m.created_at
$function$;
revoke all on function public.portal_thread_messages_list(uuid) from public, anon;
grant execute on function public.portal_thread_messages_list(uuid) to authenticated;

-- Portal writes -------------------------------------------------------------------------------------------------------
-- p_id: the id the browser picked so files could be uploaded first (left out for a request without files).
create or replace function public.portal_new_thread(p_ref text, p_topic text, p_body text, p_files jsonb default '[]'::jsonb, p_id uuid default null)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_party uuid := public.portal_me_party(); v_agent uuid := public.portal_me_agent(); v_ship uuid; v_booking uuid;
        v_id uuid := coalesce(p_id, gen_random_uuid()); v_name text; v_files jsonb;
begin
  if v_party is null and v_agent is null then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if not public.portal_role_can('requests') then raise exception 'Your login cannot send requests. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_topic, ''))) < 2 then raise exception 'Say what the request is about.' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_body, ''))) < 1 then raise exception 'Write your message.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.portal_threads where id = v_id) then raise exception 'Start the request again.' using errcode = 'unique_violation'; end if;
  if nullif(btrim(coalesce(p_ref, '')), '') is not null then
    if public.is_rks_tenant(public.auth_tenant_id()) then
      select x.id into v_ship from public.rks_portal_shipments() x where x.ref = btrim(p_ref);
    else
      select b.id into v_booking from public.bookings b
       where b.tenant_id = public.auth_tenant_id() and b.booking_ref = btrim(p_ref) and public.portal_can_see_booking(b.id) limit 1;
    end if;
    if v_ship is null and v_booking is null then raise exception 'That shipment was not found.' using errcode = 'no_data_found'; end if;
  end if;
  v_files := public.portal_thread_files(v_id, p_files);
  select coalesce(nullif(btrim(p.name), ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  insert into public.portal_threads (id, tenant_id, party_id, agent_id, portal_kind, ff_shipment_id, booking_id, topic, created_by)
  values (v_id, public.auth_tenant_id(), v_party, v_agent, public.portal_kind(), v_ship, v_booking, left(btrim(p_topic), 120), auth.uid());
  insert into public.portal_thread_messages (thread_id, tenant_id, author_user, author_name, from_portal, body, files)
  values (v_id, public.auth_tenant_id(), auth.uid(), v_name, true, left(btrim(p_body), 4000), v_files);
  return v_id;
end $function$;
revoke all on function public.portal_new_thread(text, text, text, jsonb, uuid) from public, anon;
grant execute on function public.portal_new_thread(text, text, text, jsonb, uuid) to authenticated;

create or replace function public.portal_reply(p_thread uuid, p_body text, p_files jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_name text; v_files jsonb; v_body text;
begin
  if not exists (select 1 from public.portal_threads t where t.id = p_thread and t.tenant_id = public.auth_tenant_id()
                   and public.portal_owns_thread(t.party_id, t.agent_id, t.portal_kind)) then
    raise exception 'That request was not found.' using errcode = 'no_data_found';
  end if;
  if not public.portal_role_can('requests') then raise exception 'Your login cannot send requests. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  v_files := public.portal_thread_files(p_thread, p_files);
  v_body := nullif(btrim(coalesce(p_body, '')), '');
  if v_body is null and jsonb_array_length(v_files) = 0 then raise exception 'Write your message.' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(p.name), ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  insert into public.portal_thread_messages (thread_id, tenant_id, author_user, author_name, from_portal, body, files)
  values (p_thread, public.auth_tenant_id(), auth.uid(), v_name, true,
          left(coalesce(v_body, case when jsonb_array_length(v_files) = 1 then 'Attached a file.' else 'Attached ' || jsonb_array_length(v_files) || ' files.' end), 4000), v_files);
  -- A portal reply opens a closed request again, so staff see it.
  update public.portal_threads set status = 'Open', updated_at = now() where id = p_thread;
end $function$;
revoke all on function public.portal_reply(uuid, text, jsonb) from public, anon;
grant execute on function public.portal_reply(uuid, text, jsonb) to authenticated;

-- Staff write ---------------------------------------------------------------------------------------------------------
create or replace function public.staff_portal_reply(p_thread uuid, p_body text, p_internal boolean, p_files jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_name text; v_files jsonb; v_body text;
begin
  if not public.is_staff() then raise exception 'Staff only.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.portal_threads t where t.id = p_thread and t.tenant_id = public.auth_tenant_id()) then
    raise exception 'That request was not found.' using errcode = 'no_data_found';
  end if;
  v_files := public.portal_thread_files(p_thread, p_files, coalesce(p_internal, false));
  v_body := nullif(btrim(coalesce(p_body, '')), '');
  if v_body is null and jsonb_array_length(v_files) = 0 then raise exception 'Write a reply.' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(p.name), ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  insert into public.portal_thread_messages (thread_id, tenant_id, author_user, author_name, from_portal, internal, body, files)
  values (p_thread, public.auth_tenant_id(), auth.uid(), v_name, false, coalesce(p_internal, false),
          left(coalesce(v_body, case when jsonb_array_length(v_files) = 1 then 'Attached a file.' else 'Attached ' || jsonb_array_length(v_files) || ' files.' end), 4000), v_files);
  -- An internal note does not move the request in the portal's list.
  if not coalesce(p_internal, false) then update public.portal_threads set updated_at = now() where id = p_thread; end if;
end $function$;
revoke all on function public.staff_portal_reply(uuid, text, boolean, jsonb) from public, anon;
grant execute on function public.staff_portal_reply(uuid, text, boolean, jsonb) to authenticated;
