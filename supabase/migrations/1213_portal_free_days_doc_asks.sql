-- 1213 The last two portal alerts from the pack (section 10): box free days, and documents asked from a portal login.
--
-- A. Box free days (Kinetic customer and agent).
--    portal_free_day_alerts() looks at every Kinetic NVOCC booking that has a customer party or a POD agent and a box
--    whose clock is running (kl_box_clock, the same clock the portal shows). Once per box and stage it tells the
--    customer and the POD agent:
--      * "soon": the last free day is within 2 days, with the date to return the box by;
--      * "past": the free days are over (charges would start). No amounts ever (open question 3); detention comes on the Kinetic invoice.
--    The alert is the bell row plus the email (type free_days, 1207), sent once (alert_log, kind portal_free_days).
--    kl_box_clock only answers a signed-in company login, so the job reads it as an Admin of that company, inside this
--    function only. pg_cron runs it daily at 09:00 India time (03:30 UTC) when pg_cron is installed.
--
-- B. Documents asked from a portal login (all three portals).
--    Staff ask with staff_ask_document(): a request thread (1203) opens to that customer or agent, with the staff note as
--    its first message, and a row in portal_doc_asks. The login gets the bell and email "document_asked" (not the usual
--    reply alert). The login answers by replying in that thread with the file; the ask then reads Sent. Staff mark it
--    Done (the login hears "received") or Cancelled with staff_doc_ask_set(). Portal logins read their asks through
--    portal_my_doc_asks(); staff read through staff_doc_asks().
--
-- C. Boxes with me (pack KC07) shows where each box goes back: kl_customer_box_depots() gives the return depot of the
--    customer's bookings that have a box out. kl_customer_boxes_with_me() (1010) is left exactly as it is.
--
-- Needs 1200 to 1211 (independent of 1212, container dates). Apply on a Supabase branch first and run 1213_proof.sql. Undo: 1213_undo.sql.

-- A. Free days ---------------------------------------------------------------------------------------------------------------
create or replace function public.portal_free_day_alerts() returns integer
language plpgsql security definer set search_path to 'public' as $function$
declare
  t record; b record; k record; v_admin uuid; n int := 0;
  v_sub text := current_setting('request.jwt.claim.sub', true);
  v_claims text := current_setting('request.jwt.claims', true);
  v_headers text := current_setting('request.headers', true);
  v_soon text[]; v_past text[]; v_by date; v_ended date; v_today date := public.kl_local_date(now());
begin
  for t in select x.id, x.portal_code from public.tenants x
            where public.kl_tenant(x.id) and x.portal_kinds && array['customer', 'agent']::text[] loop
    select m.user_id into v_admin from public.memberships m join public.profiles p on p.id = m.user_id
     where m.tenant_id = t.id and m.role = 'admin' and p.status = 'Active' and not public.data_use_pending(m.user_id)
     order by m.created_at limit 1;
    if v_admin is null then continue; end if;
    -- Read the box clock as that company's Admin (local to this transaction; put back below).
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    perform set_config('request.headers', case when t.portal_code is null then '{}' else json_build_object('x-sd-company', t.portal_code)::text end, true);
    if public.auth_tenant_id() is distinct from t.id then continue; end if;

    for b in select x.id, x.booking_ref, public.try_uuid(x.booking_party_id) party, x.pod_agent_id
               from public.bookings x
              where x.tenant_id = t.id and x.module = 'nvocc'
                and not coalesce(x.voided, false) and not coalesce(x.cancelled, false) and not coalesce(x.is_test, false)
                and (public.try_uuid(x.booking_party_id) is not null or x.pod_agent_id is not null)
                and exists (select 1 from public.booking_containers bc where bc.booking_id = x.id) loop
      v_soon := '{}'; v_past := '{}'; v_by := null; v_ended := null;
      -- first_charge_date is the first day after the free days; the box should be back the day before.
      for k in select c.container_id, c.container_no, c.first_charge_date, (c.first_charge_date <= v_today) past
                 from public.kl_box_clock(b.id) c
                where c.clock_start is not null and c.clock_end is null and c.first_charge_date is not null
                  and c.first_charge_date - v_today <= 3 loop
        insert into public.alert_log (kind, key)
        values ('portal_free_days', b.id::text || ':' || k.container_id::text || ':' || case when k.past then 'past' else 'soon' end)
        on conflict do nothing;
        if not found then continue; end if;
        if k.past then
          v_past := v_past || k.container_no; v_ended := least(coalesce(v_ended, k.first_charge_date - 1), k.first_charge_date - 1);
        else
          v_soon := v_soon || k.container_no; v_by := least(coalesce(v_by, k.first_charge_date - 1), k.first_charge_date - 1);
        end if;
      end loop;
      if cardinality(v_soon) > 0 then
        perform public.portal_notify_booking(t.id, b.party, b.pod_agent_id, 'free_days',
          'Free days ending: ' || coalesce(b.booking_ref, 'your booking'),
          'Return ' || array_to_string(v_soon, ', ') || coalesce(' by ' || to_char(v_by, 'DD Mon YYYY'), ' soon') || ' (booking '
            || coalesce(b.booking_ref, '') || ').', 'boxes', 'boxes');
        n := n + 1;
      end if;
      if cardinality(v_past) > 0 then
        perform public.portal_notify_booking(t.id, b.party, b.pod_agent_id, 'free_days',
          'Past free days: ' || coalesce(b.booking_ref, 'your booking'),
          'The free days for ' || array_to_string(v_past, ', ') || coalesce(' ended on ' || to_char(v_ended, 'DD Mon YYYY'), ' are over')
            || '. Please return ' || case when cardinality(v_past) = 1 then 'it' else 'them' end || ' as soon as you can.', 'boxes', 'boxes');
        n := n + 1;
      end if;
    end loop;
  end loop;
  perform set_config('request.jwt.claim.sub', coalesce(v_sub, ''), true);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  perform set_config('request.headers', coalesce(v_headers, ''), true);
  return n;
end $function$;
revoke all on function public.portal_free_day_alerts() from public, anon, authenticated;

do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(j.jobid) from cron.job j where j.jobname = 'portal-free-days';
    perform cron.schedule('portal-free-days', '30 3 * * *', 'select public.portal_free_day_alerts()');
  end if;
end $do$;

-- B. Documents asked from a portal login -----------------------------------------------------------------------------------
create table if not exists public.portal_doc_asks (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenants(id),
  thread_id      uuid not null unique references public.portal_threads(id) on delete cascade,
  portal_kind    text not null check (portal_kind in ('customer', 'agent')),
  party_id       uuid references public.parties(id),
  agent_id       uuid references public.agents(id),
  booking_id     uuid references public.bookings(id),
  ff_shipment_id uuid references public.ff_shipments(id),
  doc_type       text not null check (length(btrim(doc_type)) between 2 and 80),
  due_on         date,
  status         text not null default 'Open' check (status in ('Open', 'Sent', 'Done', 'Cancelled')),
  asked_by       uuid not null,
  asked_by_name  text,
  created_at     timestamptz not null default now(),
  answered_at    timestamptz,
  closed_at      timestamptz,
  closed_by      uuid,
  check (ff_shipment_id is null or booking_id is null),
  check ((portal_kind = 'customer' and party_id is not null and agent_id is null)
      or (portal_kind = 'agent' and agent_id is not null and party_id is null))
);
create index if not exists portal_doc_asks_owner_idx on public.portal_doc_asks (tenant_id, party_id, agent_id, status);
alter table public.portal_doc_asks enable row level security;
revoke all on public.portal_doc_asks from anon;
revoke insert, update, delete on public.portal_doc_asks from authenticated;
drop policy if exists "staff read document asks" on public.portal_doc_asks;
create policy "staff read document asks" on public.portal_doc_asks for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.is_staff());
-- No write policies: staff write through the functions below, portal logins only read through portal_my_doc_asks().

-- The first message of an ask sends "document_asked", not the usual "New reply" alert (1207).
create or replace function public.tg_portal_staff_reply() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare th public.portal_threads%rowtype;
begin
  if new.from_portal or new.internal then return new; end if;
  if coalesce(current_setting('portal.doc_ask_first', true), '') = '1' then return new; end if;
  select * into th from public.portal_threads where id = new.thread_id;
  if not found then return new; end if;
  perform public.portal_notify_party(th.tenant_id, case when th.portal_kind = 'agent' then th.agent_id else th.party_id end, th.portal_kind, 'request_reply',
    'New reply on "' || left(th.topic, 80) || '"', left(new.body, 300),
    case when th.portal_kind = 'agent' then '/agent/messages' else '/requests' end);
  return new;
end $function$;

-- Customers and agents a company can ask: those with a portal login there.
create or replace function public.staff_portal_owners()
returns table (portal_kind text, owner_id uuid, name text)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.is_staff() or public.auth_tenant_id() is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select distinct pa.kind, coalesce(pa.party_id, pa.agent_id),
         coalesce(case when pa.kind = 'agent' then (select a.name from public.agents a where a.id = pa.agent_id)
                       else (select p.legal_name from public.parties p where p.id = pa.party_id) end, 'Unnamed')
    from public.portal_accounts pa
   where pa.tenant_id = public.auth_tenant_id() and pa.kind in ('customer', 'agent')
     and coalesce(pa.party_id, pa.agent_id) is not null and not coalesce(pa.is_test, false)
   order by 3;
end $function$;
revoke all on function public.staff_portal_owners() from public, anon;
grant execute on function public.staff_portal_owners() to authenticated;

-- That customer's or agent's latest bookings (Kinetic) or shipments (RKS), to ask about one of them.
create or replace function public.staff_portal_owner_refs(p_kind text, p_owner uuid)
returns table (ref_id uuid, ref text, created_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_staff() or v_t is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select x.id, x.r, x.c from (
    select b.id, b.booking_ref r, b.created_at c from public.bookings b
     where b.tenant_id = v_t and not coalesce(b.voided, false) and not coalesce(b.cancelled, false)
       and case when p_kind = 'agent' then b.pod_agent_id = p_owner else b.booking_party_id = p_owner::text end
    union all
    select s.id, coalesce(s.ref, s.hbl_no), s.created_at from public.ff_shipments s
     where s.tenant_id = v_t and p_kind = 'customer'
       and (s.booking_party_id::text = p_owner::text or public.try_uuid(s.customer_id::text) = p_owner)
  ) x where x.r is not null order by x.c desc limit 100;
end $function$;
revoke all on function public.staff_portal_owner_refs(text, uuid) from public, anon;
grant execute on function public.staff_portal_owner_refs(text, uuid) to authenticated;

create or replace function public.staff_ask_document(p_kind text, p_owner uuid, p_ref_id uuid, p_doc_type text, p_note text, p_due date default null)
returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare
  v_t uuid := public.auth_tenant_id(); v_booking uuid; v_ff uuid; v_ref text; v_thread uuid; v_ask uuid;
  v_doc text := btrim(coalesce(p_doc_type, '')); v_name text; v_body text;
begin
  if not public.is_staff() or v_t is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_kind not in ('customer', 'agent') then raise exception 'Choose a customer or an agent.'; end if;
  if length(v_doc) < 2 or length(v_doc) > 80 then raise exception 'Say which document you need.'; end if;
  if p_due is not null and p_due < current_date then raise exception 'The date to send it by is in the past.'; end if;
  if not exists (select 1 from public.portal_accounts pa where pa.tenant_id = v_t and pa.kind = p_kind
                  and case when p_kind = 'agent' then pa.agent_id = p_owner else pa.party_id = p_owner end) then
    raise exception 'That % has no portal login at this company.', p_kind;
  end if;
  if p_ref_id is not null then
    select r.ref_id, r.ref into v_booking, v_ref from public.staff_portal_owner_refs(p_kind, p_owner) r where r.ref_id = p_ref_id;
    if v_booking is null then raise exception 'That booking or shipment is not one of theirs.'; end if;
    if not exists (select 1 from public.bookings b where b.id = v_booking) then v_ff := v_booking; v_booking := null; end if;
  end if;
  select p.name into v_name from public.profiles p where p.id = auth.uid();
  v_body := coalesce(nullif(btrim(p_note), ''), 'Please send us the ' || v_doc || coalesce(' for ' || v_ref, '') || '.')
            || coalesce(' Please send it by ' || to_char(p_due, 'DD Mon YYYY') || '.', '')
            || ' Reply here and attach the file.';

  insert into public.portal_threads (tenant_id, party_id, agent_id, portal_kind, ff_shipment_id, booking_id, topic, created_by)
  values (v_t, case when p_kind = 'customer' then p_owner end, case when p_kind = 'agent' then p_owner end, p_kind, v_ff, v_booking,
          left('Document needed: ' || v_doc || coalesce(' for ' || v_ref, ''), 120), auth.uid())
  returning id into v_thread;
  insert into public.portal_doc_asks (tenant_id, thread_id, portal_kind, party_id, agent_id, booking_id, ff_shipment_id, doc_type, due_on, asked_by, asked_by_name)
  values (v_t, v_thread, p_kind, case when p_kind = 'customer' then p_owner end, case when p_kind = 'agent' then p_owner end,
          v_booking, v_ff, v_doc, p_due, auth.uid(), v_name)
  returning id into v_ask;
  perform set_config('portal.doc_ask_first', '1', true);
  insert into public.portal_thread_messages (thread_id, tenant_id, author_user, author_name, from_portal, internal, body)
  values (v_thread, v_t, auth.uid(), v_name, false, false, left(v_body, 4000));
  perform set_config('portal.doc_ask_first', '', true);

  perform public.portal_notify_party(v_t, p_owner, p_kind, 'document_asked',
    'Document needed: ' || v_doc || coalesce(' for ' || v_ref, ''), left(v_body, 300),
    case when p_kind = 'agent' then '/agent/documents' else '/documents' end);
  return v_ask;
end $function$;
revoke all on function public.staff_ask_document(text, uuid, uuid, text, text, date) from public, anon;
grant execute on function public.staff_ask_document(text, uuid, uuid, text, text, date) to authenticated;

-- Staff close an ask (Done: the login hears it was received) or open it again.
create or replace function public.staff_doc_ask_set(p_ask uuid, p_status text) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare a public.portal_doc_asks%rowtype;
begin
  if not public.is_staff() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into a from public.portal_doc_asks where id = p_ask and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_status not in ('Open', 'Done', 'Cancelled') then raise exception 'Unknown status %.', p_status; end if;
  update public.portal_doc_asks
     set status = p_status,
         closed_at = case when p_status = 'Open' then null else now() end,
         closed_by = case when p_status = 'Open' then null else auth.uid() end
   where id = a.id;
  update public.portal_threads set status = case when p_status = 'Open' then 'Open' else 'Closed' end, updated_at = now() where id = a.thread_id;
  if p_status = 'Done' then
    perform public.portal_notify_party(a.tenant_id, coalesce(a.party_id, a.agent_id), a.portal_kind, 'upload_decided',
      'Received: ' || a.doc_type, 'Thank you. We have the ' || a.doc_type || '.',
      case when a.portal_kind = 'agent' then '/agent/documents' else '/documents' end);
  end if;
end $function$;
revoke all on function public.staff_doc_ask_set(uuid, text) from public, anon;
grant execute on function public.staff_doc_ask_set(uuid, text) to authenticated;

-- A portal reply with a file on an open ask marks it Sent.
create or replace function public.tg_portal_doc_ask_answered() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
begin
  if new.from_portal and jsonb_array_length(new.files) > 0 then
    update public.portal_doc_asks set status = 'Sent', answered_at = now() where thread_id = new.thread_id and status = 'Open';
  end if;
  return new;
end $function$;
drop trigger if exists portal_doc_ask_answered on public.portal_thread_messages;
create trigger portal_doc_ask_answered after insert on public.portal_thread_messages
  for each row execute function public.tg_portal_doc_ask_answered();

-- What the signed-in portal login has been asked for.
create or replace function public.portal_my_doc_asks()
returns table (id uuid, thread_id uuid, doc_type text, ref text, booking_id uuid, ff_shipment_id uuid, due_on date, status text, created_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select a.id, a.thread_id, a.doc_type,
         coalesce((select b.booking_ref from public.bookings b where b.id = a.booking_id),
                  (select coalesce(s.ref, s.hbl_no) from public.ff_shipments s where s.id = a.ff_shipment_id)),
         a.booking_id, a.ff_shipment_id, a.due_on, a.status, a.created_at
    from public.portal_doc_asks a
   where a.tenant_id = public.auth_tenant_id() and a.status <> 'Cancelled'
     and public.portal_owns_thread(a.party_id, a.agent_id, a.portal_kind)
   order by (a.status = 'Open') desc, a.due_on nulls last, a.created_at desc
$function$;
revoke all on function public.portal_my_doc_asks() from public, anon;
grant execute on function public.portal_my_doc_asks() to authenticated;

-- Staff list: every ask of the company, with who it went to.
create or replace function public.staff_doc_asks()
returns table (id uuid, thread_id uuid, portal_kind text, owner_name text, doc_type text, ref text, due_on date, status text,
               asked_by_name text, created_at timestamptz, answered_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.is_staff() or public.auth_tenant_id() is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select a.id, a.thread_id, a.portal_kind,
         coalesce((select p.legal_name from public.parties p where p.id = a.party_id), (select g.name from public.agents g where g.id = a.agent_id)),
         a.doc_type,
         coalesce((select b.booking_ref from public.bookings b where b.id = a.booking_id),
                  (select coalesce(s.ref, s.hbl_no) from public.ff_shipments s where s.id = a.ff_shipment_id)),
         a.due_on, a.status, a.asked_by_name, a.created_at, a.answered_at
    from public.portal_doc_asks a
   where a.tenant_id = public.auth_tenant_id()
   order by (a.status in ('Open', 'Sent')) desc, a.created_at desc
   limit 300;
end $function$;
revoke all on function public.staff_doc_asks() from public, anon;
grant execute on function public.staff_doc_asks() to authenticated;

-- C. Return depot per booking for Boxes with me (KC07). Same depot as the customer's booking page (1010 kl_customer_booking).
create or replace function public.kl_customer_box_depots()
returns table (booking_id uuid, return_depot text)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  perform public.kl_portal_check('customer');
  return query
  select b.id, (select d.name || coalesce(', ' || d.city, '') from public.empty_depots d where d.id = coalesce(b.return_depot_id, b.depot_id))
    from public.bookings b
   where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and b.booking_party_id = public.portal_party_id()::text
     and not coalesce(b.voided, false) and not coalesce(b.cancelled, false)
     and exists (select 1 from public.booking_containers bc where bc.booking_id = b.id);
end $function$;
revoke all on function public.kl_customer_box_depots() from public, anon;
grant execute on function public.kl_customer_box_depots() to authenticated;
