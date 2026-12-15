-- 1203 Requests and messages for the RKS customer portal (docs/PORTAL_PLAN.md, phase 5; pack screen R08).
--
-- A customer asks RKS anything, about one of its shipments or in general, and reads the replies. One thread per
-- question, Open or Closed. Staff notes (internal = true) never reach the portal.
--   * The portal reaches the tables only through the security-definer functions below, which check
--     rks_portal_party() (1201): its own company, its own party, a customer login.
--   * Staff of the company read and write through row-level security (is_staff in that company).
-- The staff screen to answer requests and the reply email (1207) are not built yet.
-- Needs 1200 and 1201. Apply on a Supabase branch first and run 1203_proof.sql.

create table if not exists public.portal_threads (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id),
  party_id       uuid not null references public.parties(id),
  ff_shipment_id uuid references public.ff_shipments(id),
  topic          text not null check (length(btrim(topic)) between 2 and 120),
  status         text not null default 'Open' check (status in ('Open', 'Closed')),
  created_by     uuid not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists portal_threads_party_idx on public.portal_threads (tenant_id, party_id, updated_at desc);

create table if not exists public.portal_thread_messages (
  id          uuid primary key default gen_random_uuid(),
  thread_id   uuid not null references public.portal_threads(id) on delete cascade,
  tenant_id   uuid not null references public.tenants(id),
  author_user uuid not null,
  author_name text,
  from_portal boolean not null default false,
  internal    boolean not null default false,
  body        text not null check (length(btrim(body)) between 1 and 4000),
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
drop policy if exists "staff write portal thread messages" on public.portal_thread_messages;
create policy "staff write portal thread messages" on public.portal_thread_messages for insert to authenticated
  with check (tenant_id = (select public.auth_tenant_id()) and public.is_staff() and author_user = auth.uid() and not from_portal
              and exists (select 1 from public.portal_threads t where t.id = thread_id and t.tenant_id = (select public.auth_tenant_id())));

-- Portal reads --------------------------------------------------------------------------------------------------------
create or replace function public.rks_portal_threads()
returns table (id uuid, topic text, status text, booking_ref text, updated_at timestamptz, last_from_portal boolean, messages integer)
language sql stable security definer set search_path to 'public' as $function$
  select t.id, t.topic, t.status, s.ref, t.updated_at,
         (select m.from_portal from public.portal_thread_messages m where m.thread_id = t.id and not m.internal order by m.created_at desc limit 1),
         (select count(*)::int from public.portal_thread_messages m where m.thread_id = t.id and not m.internal)
    from public.portal_threads t
    left join public.ff_shipments s on s.id = t.ff_shipment_id
   where t.tenant_id = public.auth_tenant_id() and t.party_id = public.rks_portal_party()
   order by t.updated_at desc
$function$;
revoke all on function public.rks_portal_threads() from public, anon;
grant execute on function public.rks_portal_threads() to authenticated;

create or replace function public.rks_portal_thread_messages(p_thread uuid)
returns table (id uuid, from_portal boolean, author_name text, body text, created_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select m.id, m.from_portal, case when m.from_portal then m.author_name else coalesce(tn.name, 'RKS') end, m.body, m.created_at
    from public.portal_thread_messages m
    join public.portal_threads t on t.id = m.thread_id
    left join public.tenants tn on tn.id = t.tenant_id
   where m.thread_id = p_thread and not m.internal
     and t.tenant_id = public.auth_tenant_id() and t.party_id = public.rks_portal_party()
   order by m.created_at
$function$;
revoke all on function public.rks_portal_thread_messages(uuid) from public, anon;
grant execute on function public.rks_portal_thread_messages(uuid) to authenticated;

-- Portal writes -------------------------------------------------------------------------------------------------------
create or replace function public.rks_portal_new_thread(p_ref text, p_topic text, p_body text)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_party uuid := public.rks_portal_party(); v_ship uuid; v_id uuid; v_name text;
begin
  if v_party is null then raise exception 'Customer portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_topic, ''))) < 2 then raise exception 'Say what the request is about.' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_body, ''))) < 1 then raise exception 'Write your message.' using errcode = 'check_violation'; end if;
  if nullif(btrim(coalesce(p_ref, '')), '') is not null then
    select x.id into v_ship from public.rks_portal_shipments() x where x.ref = btrim(p_ref);
    if v_ship is null then raise exception 'That shipment was not found.' using errcode = 'no_data_found'; end if;
  end if;
  select coalesce(nullif(btrim(p.name), ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  insert into public.portal_threads (tenant_id, party_id, ff_shipment_id, topic, created_by)
  values (public.auth_tenant_id(), v_party, v_ship, left(btrim(p_topic), 120), auth.uid()) returning id into v_id;
  insert into public.portal_thread_messages (thread_id, tenant_id, author_user, author_name, from_portal, body)
  values (v_id, public.auth_tenant_id(), auth.uid(), v_name, true, left(btrim(p_body), 4000));
  return v_id;
end $function$;
revoke all on function public.rks_portal_new_thread(text, text, text) from public, anon;
grant execute on function public.rks_portal_new_thread(text, text, text) to authenticated;

create or replace function public.rks_portal_reply(p_thread uuid, p_body text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_name text;
begin
  if not exists (select 1 from public.portal_threads t where t.id = p_thread and t.tenant_id = public.auth_tenant_id()
                   and t.party_id = public.rks_portal_party()) then
    raise exception 'That request was not found.' using errcode = 'no_data_found';
  end if;
  if length(btrim(coalesce(p_body, ''))) < 1 then raise exception 'Write your message.' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(p.name), ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  insert into public.portal_thread_messages (thread_id, tenant_id, author_user, author_name, from_portal, body)
  values (p_thread, public.auth_tenant_id(), auth.uid(), v_name, true, left(btrim(p_body), 4000));
  -- A customer reply opens a closed request again, so RKS sees it.
  update public.portal_threads set status = 'Open', updated_at = now() where id = p_thread;
end $function$;
revoke all on function public.rks_portal_reply(uuid, text) from public, anon;
grant execute on function public.rks_portal_reply(uuid, text) to authenticated;
