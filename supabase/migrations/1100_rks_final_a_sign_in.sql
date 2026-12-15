-- RKS final decisions, Part A (Login). File only: Ameya applies it. Safe to run twice.
--  1. "Stay signed in" keeps a device for 7 days, not 30 (register_device redefined; the body is 0182's with the interval changed).
--  2. After 5 wrong passwords the sign-in locks for 15 minutes (already so since 0127); an Admin can now unlock it early: admin_unlock_login().
--     login_lock_of() tells the person page whether someone is locked right now.
--  3. When someone sets a new password from a reset link, every Admin of their company gets a bell note: password_reset_done().
--  Email OTP at sign-in stays optional: it is off until security_settings.login_email_otp is ticked (0700), so nothing changes here.

------------------------------------------------------------ 1. remembered device: 7 days
create or replace function public.register_device(p_key text, p_label text, p_remember boolean default false) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ua text; d public.user_devices%rowtype;
begin
  if auth.uid() is null or coalesce(p_key, '') = '' then return jsonb_build_object('remembered', false); end if;
  begin v_ua := left(current_setting('request.headers', true)::json ->> 'user-agent', 300); exception when others then v_ua := null; end;
  insert into public.user_devices (user_id, tenant_id, device_key, label, user_agent, remembered, expires_at)
  values (auth.uid(), public.kyc_tenant(), left(p_key, 80), left(p_label, 120), v_ua, coalesce(p_remember, false), case when p_remember then now() + interval '7 days' end)
  on conflict (user_id, device_key) do update set
    last_seen_at = now(), user_agent = coalesce(excluded.user_agent, public.user_devices.user_agent), label = coalesce(excluded.label, public.user_devices.label),
    revoked_at = case when p_remember then null else public.user_devices.revoked_at end,
    remembered = case when p_remember then true else public.user_devices.remembered end,
    expires_at = case when p_remember then now() + interval '7 days' else public.user_devices.expires_at end;
  select * into d from public.user_devices where user_id = auth.uid() and device_key = left(p_key, 80);
  return jsonb_build_object('remembered', d.remembered and d.revoked_at is null and (d.expires_at is null or d.expires_at > now()));
end $fn$;
revoke all on function public.register_device(text, text, boolean) from public, anon;
grant execute on function public.register_device(text, text, boolean) to authenticated;

-- devices remembered under the old rule keep at most 7 days from now
update public.user_devices set expires_at = least(expires_at, now() + interval '7 days') where remembered and expires_at > now() + interval '7 days';

------------------------------------------------------------ 2. Admin unlock
create or replace function public.login_lock_of(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_email text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can see this'; end if;
  select lower(trim(p.email)) into v_email from public.profiles p
   where p.id = p_user and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = public.auth_tenant_id());
  if v_email is null then return jsonb_build_object('locked', false, 'retry_after_seconds', 0); end if;
  return public._lock_state(v_email);
end $fn$;
revoke all on function public.login_lock_of(uuid) from public, anon;
grant execute on function public.login_lock_of(uuid) to authenticated;

-- A good attempt resets the count (_lock_state counts failures only after the last good one), so the lock lifts at once.
create or replace function public.admin_unlock_login(p_user uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v_email text; v_name text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can unlock a sign-in'; end if;
  select lower(trim(p.email)), p.name into v_email, v_name from public.profiles p
   where p.id = p_user and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = public.auth_tenant_id());
  if v_email is null then raise exception 'That person is not in this company'; end if;
  insert into public.login_attempts (email, ok) values (v_email, true);
  return jsonb_build_object('unlocked', true, 'name', v_name);
end $fn$;
revoke all on function public.admin_unlock_login(uuid) from public, anon;
grant execute on function public.admin_unlock_login(uuid) to authenticated;

------------------------------------------------------------ 3. Admins hear about a password reset
create or replace function public.password_reset_done() returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_name text; m record;
begin
  if auth.uid() is null then return; end if;
  select coalesce(nullif(p.name, ''), p.email) into v_name from public.profiles p where p.id = auth.uid();
  for m in
    select distinct a.user_id, a.tenant_id
      from public.memberships mine
      join public.memberships a on a.tenant_id = mine.tenant_id and a.role = 'admin' and a.user_id <> auth.uid()
      join public.profiles ap on ap.id = a.user_id and coalesce(ap.status, 'Active') = 'Active'
     where mine.user_id = auth.uid()
  loop
    insert into public.notifications (tenant_id, user_id, type, title, body, link)
    values (m.tenant_id, m.user_id, 'password_reset', v_name || ' reset their password', 'They set a new password from the emailed link.', '/admin/users');
  end loop;
end $fn$;
revoke all on function public.password_reset_done() from public, anon;
grant execute on function public.password_reset_done() to authenticated;
