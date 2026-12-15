-- 1207 Portal notifications and company emails (portal pack 2.4 and section 10). PREPARED, NOT APPLIED.
--   * company_email_settings: one row per company with its own sender, name, reply-to, logo and portal address.
--     RKS is seeded with system@rks-global.com (pack 2.4, already used by 0652). Kinetic's sender stays empty until
--     open decision Q5 picks a name on kintlog.com; until then Kinetic mails are written to the outbox as Skipped
--     with the reason, so nothing is lost and nothing goes out.
--   * notification_outbox gains the sender, reply-to and link, copied from that row when the mail is queued.
--   * portal_notify(): the one way to tell a portal login something. It always adds the bell row (notifications) and
--     adds an email when that login's toggle for the type is on. notify_user (0175) only reaches staff members.
--   * Portal email toggles per type (pack R09, KC11, KA12 "Email me about"): portal_email_prefs() and
--     set_portal_email_pref().
--   * First event wired: a staff reply on a portal request or agent message (pack R08: "Every new staff reply sends an
--     email"). Internal notes never notify. Other events in the section 10 table call portal_notify_party() from the
--     functions that make them, in later files.
-- Nothing here sends mail: no sender service exists yet. The sender (an edge function reading Queued rows) is a DEV step.
-- Needs 1200 (tenants.portal_code) and 1203 (portal_threads). Apply on a Supabase branch first and run 1207_proof.sql.

-- Company senders ---------------------------------------------------------------------------------------------------------
create table if not exists public.company_email_settings (
  tenant_id      uuid primary key references public.tenants(id),
  from_address   text check (from_address is null or from_address ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'),
  from_name      text not null,
  reply_to       text check (reply_to is null or reply_to ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'),
  logo_path      text,
  portal_url     text not null check (portal_url ~ '^https://'),
  subject_prefix text not null,
  updated_at     timestamptz not null default now(),
  updated_by     uuid
);
alter table public.company_email_settings enable row level security;
drop policy if exists "staff read company email settings" on public.company_email_settings;
create policy "staff read company email settings" on public.company_email_settings for select
  using (tenant_id = (select public.auth_tenant_id()) and public.is_staff());
-- No write policy: Admins change it through set_company_email_settings().

insert into public.company_email_settings (tenant_id, from_address, from_name, portal_url, subject_prefix)
select t.id, 'system@rks-global.com', 'RKS Global Logistics', 'https://rks.shippingdesk.in', 'RKS Global Logistics'
  from public.tenants t where t.portal_code = 'rks'
on conflict (tenant_id) do nothing;
insert into public.company_email_settings (tenant_id, from_address, from_name, portal_url, subject_prefix)
select t.id, null, 'Kinetic Line', 'https://kinetic.shippingdesk.in', 'Kinetic Line'
  from public.tenants t where t.portal_code = 'kinetic'
on conflict (tenant_id) do nothing;

create or replace function public.set_company_email_settings(p_from_address text, p_from_name text, p_reply_to text, p_logo_path text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() then raise exception 'Only an Admin can change the company sender.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_from_name, ''))) < 2 then raise exception 'Give the sender a name.' using errcode = 'check_violation'; end if;
  update public.company_email_settings
     set from_address = nullif(lower(btrim(coalesce(p_from_address, ''))), ''), from_name = btrim(p_from_name),
         reply_to = nullif(lower(btrim(coalesce(p_reply_to, ''))), ''), logo_path = nullif(btrim(coalesce(p_logo_path, '')), ''),
         updated_at = now(), updated_by = auth.uid()
   where tenant_id = v_t;
  if not found then raise exception 'This company has no portal email settings.' using errcode = 'no_data_found'; end if;
end $function$;
revoke all on function public.set_company_email_settings(text, text, text, text) from public, anon;
grant execute on function public.set_company_email_settings(text, text, text, text) to authenticated;

-- Outbox: who it is from ---------------------------------------------------------------------------------------------------
alter table public.notification_outbox add column if not exists from_address text;
alter table public.notification_outbox add column if not exists from_name text;
alter table public.notification_outbox add column if not exists reply_to text;
alter table public.notification_outbox add column if not exists link text;

-- Portal email toggles -----------------------------------------------------------------------------------------------------
-- Types a portal login can switch, by portal kind, with the default for email. The bell row is always added.
create or replace function public.portal_email_types()
returns table (type text, label text, kinds text[], email_default boolean)
language sql immutable as $function$
  values
    ('request_reply',     'Replies to my requests and messages',      array['customer', 'agent'], true),
    ('hbl_draft',         'HBL drafts ready to approve',               array['customer'],          true),
    ('hbl_issued',        'HBL issued or a new version',               array['customer', 'agent'], true),
    ('eta_changed',       'Vessel sailed or ETA changed',              array['customer', 'agent'], false),
    ('arrival_notice',    'Arrival notice published',                  array['customer', 'agent'], true),
    ('do_ready',          'Delivery order ready',                      array['customer'],          true),
    ('document_asked',    'Documents asked from me',                   array['customer', 'agent'], true),
    ('upload_decided',    'My upload accepted or rejected',            array['customer', 'agent'], true),
    ('invoice_published', 'New invoices',                              array['customer'],          true),
    ('invoice_due',       'Invoice due soon or overdue',               array['customer'],          true),
    ('payment_confirmed', 'Payment confirmed',                         array['customer'],          true),
    ('free_days',         'Box free days ending or past',              array['customer', 'agent'], true),
    ('gate_move',         'Gate moves to record',                      array['agent'],             true),
    ('bl_change',         'BL change answered',                        array['agent'],             true),
    ('statement_ready',   'Statement ready',                           array['agent'],             true),
    ('booking_update',    'Booking received, confirmed or declined',   array['customer', 'agent'], true)
$function$;

create or replace function public.portal_email_on(p_tenant uuid, p_user uuid, p_type text) returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select coalesce(
    (select np.email_enabled from public.notification_prefs np where np.tenant_id = p_tenant and np.user_id = p_user and np.type = p_type),
    (select et.email_default from public.portal_email_types() et where et.type = p_type),
    false)
$function$;
revoke all on function public.portal_email_on(uuid, uuid, text) from public, anon, authenticated;

-- What the signed-in portal login sees on its profile page.
create or replace function public.portal_email_prefs()
returns table (type text, label text, email boolean)
language sql stable security definer set search_path to 'public' as $function$
  select et.type, et.label, public.portal_email_on(public.auth_tenant_id(), auth.uid(), et.type)
    from public.portal_email_types() et
   where (public.portal_me_party() is not null or public.portal_me_agent() is not null) and public.portal_kind() = any (et.kinds)
   order by et.label
$function$;
revoke all on function public.portal_email_prefs() from public, anon;
grant execute on function public.portal_email_prefs() to authenticated;

create or replace function public.set_portal_email_pref(p_type text, p_email boolean)
returns void language plpgsql security definer set search_path to 'public' as $function$
begin
  if public.portal_me_party() is null and public.portal_me_agent() is null then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.portal_email_types() et where et.type = p_type and public.portal_kind() = any (et.kinds)) then
    raise exception 'Unknown email type.' using errcode = 'restrict_violation';
  end if;
  insert into public.notification_prefs (tenant_id, user_id, type, enabled, email_enabled)
  values (public.auth_tenant_id(), auth.uid(), p_type, true, coalesce(p_email, false))
  on conflict (tenant_id, user_id, type) do update set email_enabled = excluded.email_enabled;
end $function$;
revoke all on function public.set_portal_email_pref(text, boolean) from public, anon;
grant execute on function public.set_portal_email_pref(text, boolean) to authenticated;

-- The one way to tell a portal login something -----------------------------------------------------------------------------
-- p_link is a path inside the portal ("/requests"); the mail carries the company's own address in front of it.
create or replace function public.portal_notify(p_tenant uuid, p_user uuid, p_type text, p_title text, p_body text, p_link text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare c public.company_email_settings%rowtype; v_email text; v_url text;
begin
  -- Only a live portal login of this company, of a kind the company offers; test logins get the bell but no mail.
  if not exists (select 1 from public.portal_accounts pa join public.tenants t on t.id = pa.tenant_id
                  where pa.user_id = p_user and pa.tenant_id = p_tenant and pa.kind = any (t.portal_kinds)) then return; end if;
  insert into public.notifications (tenant_id, user_id, type, title, body, link) values (p_tenant, p_user, p_type, p_title, p_body, p_link);
  if not public.portal_email_on(p_tenant, p_user, p_type) then return; end if;
  if exists (select 1 from public.portal_accounts pa where pa.user_id = p_user and pa.tenant_id = p_tenant and coalesce(pa.is_test, false)) then return; end if;
  select * into c from public.company_email_settings where tenant_id = p_tenant;
  select nullif(btrim(email), '') into v_email from public.profiles where id = p_user;
  v_url := case when c.portal_url is not null and p_link like '/%' and p_link not like '//%' then c.portal_url || p_link else c.portal_url end;
  insert into public.notification_outbox
    (tenant_id, event_type, channel, recipient, recipient_user, subject, body, entity_type, entity_id, status, provider, last_error,
     from_address, from_name, reply_to, link)
  values
    (p_tenant, 'portal_' || p_type, 'email', v_email, p_user,
     left(coalesce(c.subject_prefix || ': ', '') || p_title, 200),
     coalesce(p_body, p_title) || coalesce(E'\n\n' || 'Open it in your portal: ' || v_url, '') || E'\n\n' || coalesce(c.from_name, ''),
     'portal', p_link,
     case when v_email is null or c.from_address is null then 'Skipped' else 'Queued' end,
     case when c.from_address is not null then 'off:' || c.from_address end,
     case when v_email is null then 'The login has no email.' when c.tenant_id is null then 'No email settings for this company.'
          when c.from_address is null then 'No sender chosen for this company yet.' end,
     c.from_address, c.from_name, c.reply_to, v_url);
end $function$;
revoke all on function public.portal_notify(uuid, uuid, text, text, text, text) from public, anon, authenticated;

-- Every portal login of one party (customer, p_owner = party id) or agent office (agent, p_owner = agent id).
create or replace function public.portal_notify_party(p_tenant uuid, p_owner uuid, p_kind text, p_type text, p_title text, p_body text, p_link text)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare r record;
begin
  for r in select distinct pa.user_id from public.portal_accounts pa
            where pa.tenant_id = p_tenant and pa.kind = p_kind
              and case when p_kind = 'agent' then pa.agent_id = p_owner else pa.party_id = p_owner end loop
    perform public.portal_notify(p_tenant, r.user_id, p_type, p_title, p_body, p_link);
  end loop;
end $function$;
revoke all on function public.portal_notify_party(uuid, uuid, text, text, text, text, text) from public, anon, authenticated;

-- First event: a staff reply on a request (RKS, Kinetic customer) or an agent message -----------------------------------
create or replace function public.tg_portal_staff_reply() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare th public.portal_threads%rowtype;
begin
  if new.from_portal or new.internal then return new; end if;
  select * into th from public.portal_threads where id = new.thread_id;
  if not found then return new; end if;
  perform public.portal_notify_party(th.tenant_id, case when th.portal_kind = 'agent' then th.agent_id else th.party_id end, th.portal_kind, 'request_reply',
    'New reply on "' || left(th.topic, 80) || '"', left(new.body, 300),
    case when th.portal_kind = 'agent' then '/agent/messages' else '/requests' end);
  return new;
end $function$;
drop trigger if exists portal_staff_reply_notify on public.portal_thread_messages;
create trigger portal_staff_reply_notify after insert on public.portal_thread_messages
  for each row execute function public.tg_portal_staff_reply();

-- Staff hear about new portal messages the same way they hear about approvals (0175), only for members of the company.
create or replace function public.tg_portal_message_to_staff() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare th public.portal_threads%rowtype; r record;
begin
  if not new.from_portal then return new; end if;
  select * into th from public.portal_threads where id = new.thread_id;
  if not found then return new; end if;
  for r in select m.user_id from public.memberships m where m.tenant_id = th.tenant_id and m.role = 'admin' loop
    perform public.notify_user(th.tenant_id, r.user_id, 'approval_waiting',
      'Portal ' || case when th.portal_kind = 'agent' then 'message from an agent' else 'request' end || ': ' || left(th.topic, 80),
      left(new.body, 200), '/portal-requests');
  end loop;
  return new;
end $function$;
drop trigger if exists portal_message_to_staff on public.portal_thread_messages;
create trigger portal_message_to_staff after insert on public.portal_thread_messages
  for each row execute function public.tg_portal_message_to_staff();
