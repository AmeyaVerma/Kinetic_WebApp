-- Spec v3 Phase 2: sign-in and access (A1, A2, B4, C7, C8, D6.1, D6.3). RKS first; nothing here changes Kinetic data.
--   usernames | sign-up closed on the server | remembered devices (30 days) and active sessions | email OTP (built, OFF behind a setting)
--   login events | company logos for the chooser | invite fix

------------------------------------------------------------ 1. Usernames (firstname.lastname, unique, lower case, set by an Admin)
alter table public.profiles add column if not exists username text;
create unique index if not exists profiles_username_uniq on public.profiles (lower(username)) where username is not null;

create or replace function public.set_username(p_user uuid, p_username text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v text := lower(trim(coalesce(p_username, '')));
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can set a username.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.memberships where user_id = p_user and tenant_id = public.auth_tenant_id()) then raise exception 'That person is not a member of this company.' using errcode = 'no_data_found'; end if;
  if v = '' then update public.profiles set username = null where id = p_user; return; end if;
  if v !~ '^[a-z0-9]+(\.[a-z0-9]+)*$' or length(v) < 3 or length(v) > 40 then raise exception 'Use lower-case letters and numbers, with dots between names, like firstname.lastname.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.profiles where lower(username) = v and id <> p_user) then raise exception 'That username is already taken.' using errcode = 'unique_violation'; end if;
  update public.profiles set username = v where id = p_user;
end $fn$;
revoke all on function public.set_username(uuid, text) from public, anon;
grant execute on function public.set_username(uuid, text) to authenticated;

-- The sign-in screen asks the server for the email behind a username (the email itself is not typed or shown).
create or replace function public.resolve_login(p_identifier text) returns text
language sql stable security definer set search_path to 'public' as $fn$
  select p.email from public.profiles p where lower(p.username) = lower(trim(p_identifier)) limit 1
$fn$;
revoke all on function public.resolve_login(text) from public;
grant execute on function public.resolve_login(text) to anon, authenticated;

-- starting usernames for the people already here (first.last from the name); an Admin can change any of them
do $do$
declare r record; v text;
begin
  for r in select id, name from public.profiles where username is null and name is not null loop
    v := lower(regexp_replace(regexp_replace(trim(r.name), '[^A-Za-z0-9 ]', '', 'g'), '\s+', '.', 'g'));
    if v ~ '^[a-z0-9]+(\.[a-z0-9]+)*$' and length(v) between 3 and 40 and not exists (select 1 from public.profiles where lower(username) = v) then
      update public.profiles set username = v where id = r.id;
    end if;
  end loop;
end $do$;

------------------------------------------------------------ 2. Public sign-up closed on the server
-- Anyone who signs themselves up gets a profile that can do nothing (Suspended, no role, no company). Only an Admin's Add member
-- (member_add_finish) turns a profile into a working one. The first account ever made is still the first Admin.
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare user_count int; default_tenant uuid;
begin
  select count(*) into user_count from public.profiles;
  if user_count >= 30 then raise exception 'account_limit_reached: maximum of 30 accounts allowed'; end if;
  select id into default_tenant from public.tenants order by created_at limit 1;
  if user_count = 0 then
    insert into public.profiles (id, name, email, role, status, tenant_id) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.email), new.email, 'admin', 'Active', default_tenant);
  else
    insert into public.profiles (id, name, email, role, status, tenant_id) values (new.id, coalesce(new.raw_user_meta_data ->> 'name', new.email), new.email, null, 'Suspended', default_tenant);
  end if;
  return new;
end $fn$;

-- Add member: the profile made above is set up as the role and status the Admin chose (it used to be left as it was).
create or replace function public.member_add_finish(p_actor uuid, p_tenant uuid, p_user uuid, p_name text, p_email text, p_role text, p_invited boolean) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_actor_name text; v_kyc boolean; v_status text; v_existing boolean;
begin
  if not exists (select 1 from public.memberships where user_id = p_actor and tenant_id = p_tenant and role = 'admin') then raise exception 'The caller is not an Admin of this company.' using errcode = 'insufficient_privilege'; end if;
  if p_role not in ('admin', 'ops', 'finance', 'documentation', 'sales') then raise exception 'Choose a role from the list.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.memberships where user_id = p_user and tenant_id = p_tenant) then raise exception 'That email is already a member of this company.' using errcode = 'restrict_violation'; end if;
  select coalesce(cs.require_employee_kyc, false) into v_kyc from public.company_settings cs where cs.tenant_id = p_tenant;
  v_status := case when coalesce(v_kyc, false) and p_role <> 'admin' then 'Pending KYC' else 'Active' end;
  select exists (select 1 from public.profiles where id = p_user) into v_existing;
  if not v_existing then
    insert into public.profiles (id, name, email, role, status, tenant_id, active_tenant_id) values (p_user, nullif(trim(p_name), ''), lower(trim(p_email)), p_role, v_status, p_tenant, p_tenant);
  else
    -- someone who already had an account elsewhere keeps their status; a profile made by the sign-up trigger (Suspended) is set up now
    update public.profiles set name = coalesce(nullif(trim(p_name), ''), name), role = coalesce(role, p_role), status = case when status = 'Suspended' and not exists (select 1 from public.memberships m where m.user_id = p_user) then v_status else status end,
      tenant_id = coalesce(tenant_id, p_tenant), active_tenant_id = coalesce(active_tenant_id, p_tenant) where id = p_user;
  end if;
  insert into public.memberships (user_id, tenant_id, role) values (p_user, p_tenant, p_role);
  select name into v_actor_name from public.profiles where id = p_actor;
  insert into public.member_adds (tenant_id, user_id, email, name, role, added_by, added_by_name, invited) values (p_tenant, p_user, lower(trim(p_email)), nullif(trim(p_name), ''), p_role, p_actor, v_actor_name, p_invited);
end $fn$;

------------------------------------------------------------ 3. Remembered devices (30 days), active sessions, two logouts
create table if not exists public.user_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  tenant_id uuid,
  device_key text not null,
  label text,
  user_agent text,
  remembered boolean not null default false,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  unique (user_id, device_key)
);
alter table public.user_devices enable row level security;
drop policy if exists "read own devices or admin" on public.user_devices;
create policy "read own devices or admin" on public.user_devices for select
  using (user_id = auth.uid() or (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin'));
revoke insert, update, delete on public.user_devices from anon, authenticated;

create or replace function public.register_device(p_key text, p_label text, p_remember boolean default false) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ua text; d public.user_devices%rowtype;
begin
  if auth.uid() is null or coalesce(p_key, '') = '' then return jsonb_build_object('remembered', false); end if;
  begin v_ua := left(current_setting('request.headers', true)::json ->> 'user-agent', 300); exception when others then v_ua := null; end;
  insert into public.user_devices (user_id, tenant_id, device_key, label, user_agent, remembered, expires_at)
  values (auth.uid(), public.kyc_tenant(), left(p_key, 80), left(p_label, 120), v_ua, coalesce(p_remember, false), case when p_remember then now() + interval '30 days' end)
  on conflict (user_id, device_key) do update set
    last_seen_at = now(), user_agent = coalesce(excluded.user_agent, public.user_devices.user_agent), label = coalesce(excluded.label, public.user_devices.label),
    revoked_at = case when p_remember then null else public.user_devices.revoked_at end,
    remembered = case when p_remember then true else public.user_devices.remembered end,
    expires_at = case when p_remember then now() + interval '30 days' else public.user_devices.expires_at end;
  select * into d from public.user_devices where user_id = auth.uid() and device_key = left(p_key, 80);
  return jsonb_build_object('remembered', d.remembered and d.revoked_at is null and (d.expires_at is null or d.expires_at > now()));
end $fn$;
revoke all on function public.register_device(text, text, boolean) from public, anon;
grant execute on function public.register_device(text, text, boolean) to authenticated;

create or replace function public.device_remembered(p_key text) returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  select exists (select 1 from public.user_devices d where d.user_id = auth.uid() and d.device_key = left(p_key, 80) and d.remembered and d.revoked_at is null and (d.expires_at is null or d.expires_at > now()))
$fn$;
revoke all on function public.device_remembered(text) from public, anon;
grant execute on function public.device_remembered(text) to authenticated;

create or replace function public.log_security_event(p_event text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_headers json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json); v_ip text := split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', ''), ',', 1);
begin
  if auth.uid() is null or p_event not in ('sign_out_everywhere', 'logout', 'device_forgotten', 'otp_sent', 'otp_failed', 'otp_locked', 'otp_verified') then return; end if;
  insert into public.login_history (user_id, tenant_id, signed_in_at, ip, user_agent, event) values (auth.uid(), public.kyc_tenant(), clock_timestamp(), nullif(trim(v_ip), ''), left(v_headers ->> 'user-agent', 300), p_event);
end $fn$;
revoke all on function public.log_security_event(text) from public, anon;
grant execute on function public.log_security_event(text) to authenticated;

-- "Logout and forget this device": the device record is deleted, so the next sign-in here starts fresh
create or replace function public.forget_device(p_key text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if auth.uid() is null then return; end if;
  delete from public.user_devices where user_id = auth.uid() and device_key = left(p_key, 80);
  perform public.log_security_event('device_forgotten');
end $fn$;
revoke all on function public.forget_device(text) from public, anon;
grant execute on function public.forget_device(text) to authenticated;

-- "Log out everywhere": every remembered device is forgotten too (the app also ends every session)
create or replace function public.revoke_all_devices() returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if auth.uid() is null then return; end if;
  delete from public.user_devices where user_id = auth.uid();
  perform public.log_security_event('sign_out_everywhere');
end $fn$;
revoke all on function public.revoke_all_devices() from public, anon;
grant execute on function public.revoke_all_devices() to authenticated;

------------------------------------------------------------ 4. Email OTP (built; switched OFF by the Admin setting "Require OTP" until the real email sender is set up)
insert into public.security_settings (key, value) values ('require_otp', 'false'::jsonb) on conflict (key) do nothing;
create table if not exists public.otp_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  code_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz,
  locked_until timestamptz
);
alter table public.otp_codes enable row level security;     -- no policy: nobody reads codes, only the functions below
revoke all on public.otp_codes from anon, authenticated;

create or replace function public.otp_enabled() returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  select coalesce((select (value)::text = 'true' from public.security_settings where key = 'require_otp'), false)
$fn$;
revoke all on function public.otp_enabled() from public, anon;
grant execute on function public.otp_enabled() to authenticated;

-- does this sign-in need a code? Only when the setting is on and this device is not a remembered one.
create or replace function public.otp_needed(p_device text) returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  select public.otp_enabled() and auth.uid() is not null and not public.device_remembered(p_device)
$fn$;
revoke all on function public.otp_needed(text) from public, anon;
grant execute on function public.otp_needed(text) to authenticated;

-- the 6-digit code goes to the person's email through the outbox (the email sender, when set up, sends it). Resend is allowed after 60 seconds.
create or replace function public.issue_otp() returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_code text; v_email text; v_id uuid := gen_random_uuid(); v_last timestamptz; v_lock timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  select max(created_at), max(locked_until) into v_last, v_lock from public.otp_codes where user_id = auth.uid();
  if v_lock is not null and v_lock > now() then raise exception 'Too many wrong codes. Try again in % minutes.', ceil(extract(epoch from (v_lock - now())) / 60) using errcode = 'restrict_violation'; end if;
  if v_last is not null and v_last > now() - interval '60 seconds' then raise exception 'Wait a minute before asking for another code.' using errcode = 'restrict_violation'; end if;
  v_code := lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  select email into v_email from public.profiles where id = auth.uid();
  insert into public.otp_codes (id, user_id, code_hash, expires_at) values (v_id, auth.uid(), encode(sha256(convert_to(v_code || v_id::text, 'utf8')), 'hex'), now() + interval '10 minutes');
  insert into public.notification_outbox (tenant_id, event_type, channel, recipient, recipient_user, subject, body, status)
  values (public.kyc_tenant(), 'otp', 'email', v_email, auth.uid(), 'Your sign-in code', 'Your sign-in code is ' || v_code || '. It works for 10 minutes and can be used once.', 'Queued');
  perform public.log_security_event('otp_sent');
end $fn$;
revoke all on function public.issue_otp() from public, anon;
grant execute on function public.issue_otp() to authenticated;

-- 5 wrong tries lock the code for 15 minutes; a right code can be used once. p_remember keeps this device for 30 days.
create or replace function public.verify_otp(p_code text, p_device text, p_label text default null, p_remember boolean default false) returns boolean
language plpgsql security definer set search_path to 'public' as $fn$
declare o public.otp_codes%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = 'insufficient_privilege'; end if;
  select * into o from public.otp_codes where user_id = auth.uid() and used_at is null order by created_at desc limit 1;
  if not found or o.expires_at < now() then raise exception 'That code has expired. Ask for a new one.' using errcode = 'restrict_violation'; end if;
  if o.locked_until is not null and o.locked_until > now() then raise exception 'Too many wrong codes. Try again in % minutes.', ceil(extract(epoch from (o.locked_until - now())) / 60) using errcode = 'restrict_violation'; end if;
  if encode(sha256(convert_to(coalesce(p_code, '') || o.id::text, 'utf8')), 'hex') = o.code_hash then
    update public.otp_codes set used_at = now() where id = o.id;
    perform public.register_device(p_device, p_label, p_remember);
    perform public.log_security_event('otp_verified');
    return true;
  end if;
  update public.otp_codes set attempts = attempts + 1, locked_until = case when attempts + 1 >= 5 then now() + interval '15 minutes' end where id = o.id;
  perform public.log_security_event(case when o.attempts + 1 >= 5 then 'otp_locked' else 'otp_failed' end);
  return false;
end $fn$;
revoke all on function public.verify_otp(text, text, text, boolean) from public, anon;
grant execute on function public.verify_otp(text, text, text, boolean) to authenticated;

-- a sign-in code is never readable by anyone, in the outbox viewer or by direct request
drop policy if exists no_otp_in_outbox on public.notification_outbox;
create policy no_otp_in_outbox on public.notification_outbox as restrictive for select using (event_type <> 'otp');

-- Admin switch (the setting stays false until the email sender is ready)
create or replace function public.set_require_otp(p_on boolean) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege'; end if;
  insert into public.security_settings (key, value, updated_at) values ('require_otp', to_jsonb(coalesce(p_on, false)), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $fn$;
revoke all on function public.set_require_otp(boolean) from public, anon;
grant execute on function public.set_require_otp(boolean) to authenticated;

------------------------------------------------------------ 5. Company logos for the chooser (a member can see the brand pictures of the companies they belong to)
create or replace function public.company_logos() returns table (tenant_id uuid, mark_path text, logo_path text)
language sql stable security definer set search_path to 'public' as $fn$
  select cs.tenant_id, cs.brand_mark_path, cs.logo_path from public.company_settings cs join public.memberships m on m.tenant_id = cs.tenant_id and m.user_id = auth.uid()
$fn$;
revoke all on function public.company_logos() from public, anon;
grant execute on function public.company_logos() to authenticated;
drop policy if exists "company-assets brand pictures for members" on storage.objects;
create policy "company-assets brand pictures for members" on storage.objects for select
  using (bucket_id = 'company-assets' and name ~~ '%/logo%' and (storage.foldername(name))[1]::uuid in (select m.tenant_id from public.memberships m where m.user_id = auth.uid()));

------------------------------------------------------------ 6. Access & KYC list shows each person's username
drop function if exists public.access_people();
create or replace function public.access_people() returns table (user_id uuid, name text, email text, role text, status text, last_sign_in timestamptz, kyc_status text, username text)
language plpgsql stable security definer set search_path to 'public' as $fn$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can see this.' using errcode = 'insufficient_privilege'; end if;
  return query
    select m.user_id, p.name, p.email, m.role, p.status, u.last_sign_in_at, k.status, p.username
      from public.memberships m
      join public.profiles p on p.id = m.user_id
      left join auth.users u on u.id = m.user_id
      left join public.employee_kyc k on k.user_id = m.user_id and k.tenant_id = m.tenant_id
     where m.tenant_id = public.auth_tenant_id() and m.role not in ('customer', 'agent')
     order by p.name;
end $fn$;
revoke all on function public.access_people() from public, anon;
grant execute on function public.access_people() to authenticated;
