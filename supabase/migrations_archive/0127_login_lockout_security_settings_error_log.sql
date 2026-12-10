-- Phase 1 security foundation.
--   REQ-023  sign out everywhere: a recorded security event
--   REQ-026  lockout after repeated wrong passwords, numbers kept in a setting
--   REQ-019  MFA enforcement switch (ships OFF)
--   REQ-035  error log the Admin can read
--
-- Lockout has two entry points on purpose. The Supabase Auth "password
-- verification attempt" hook (hook_password_verification_attempt) is the
-- server-side one: it runs inside Auth and also refuses a CORRECT password
-- while locked. It only runs once an Admin enables it in the Supabase dashboard
-- (Authentication > Hooks). Until then the login page goes through
-- login_lock_status / record_login_failure, which enforces the same rule for
-- anyone using the app but not for someone calling the Auth API directly.

------------------------------------------------------------------ settings
create table if not exists public.security_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
alter table public.security_settings enable row level security;

drop policy if exists "signed-in read security settings" on public.security_settings;
create policy "signed-in read security settings" on public.security_settings
  for select to authenticated using (true);

drop policy if exists "admin write security settings" on public.security_settings;
create policy "admin write security settings" on public.security_settings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

insert into public.security_settings (key, value) values
  ('lockout_max_failures',   '5'::jsonb),
  ('lockout_window_minutes', '15'::jsonb),
  ('lockout_minutes',        '15'::jsonb),
  ('mfa_enforced',           'false'::jsonb)
on conflict (key) do nothing;

create or replace function public._sec_int(p_key text, p_default int) returns int
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value #>> '{}')::int from public.security_settings where key = p_key), p_default)
$$;

------------------------------------------------------------ login history
alter table public.login_history alter column user_id drop not null;
alter table public.login_history add column if not exists event text not null default 'sign_in';
alter table public.login_history add column if not exists email_attempted text;
alter table public.login_history drop constraint if exists login_history_event_check;
alter table public.login_history add constraint login_history_event_check
  check (event in ('sign_in','failed_attempt','locked_out','sign_out_everywhere'));

drop policy if exists "admins read unattributed login failures" on public.login_history;
create policy "admins read unattributed login failures" on public.login_history
  for select to authenticated using (user_id is null and public.is_admin());

-------------------------------------------------------------- attempts table
-- No policies: only the security-definer functions below touch it.
create table if not exists public.login_attempts (
  id           bigint generated always as identity primary key,
  email        text not null,
  ok           boolean not null,
  attempted_at timestamptz not null default now()
);
create index if not exists login_attempts_email_idx on public.login_attempts (email, attempted_at desc);
alter table public.login_attempts enable row level security;

create or replace function public._lock_state(p_email text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
  v_max int := public._sec_int('lockout_max_failures', 5);
  v_win int := public._sec_int('lockout_window_minutes', 15);
  v_lock int := public._sec_int('lockout_minutes', 15);
  v_since timestamptz;
  v_count int;
  v_last timestamptz;
  v_until timestamptz;
begin
  v_since := greatest(
    now() - make_interval(mins => v_win),
    coalesce((select max(attempted_at) from public.login_attempts where email = e and ok), '-infinity'::timestamptz)
  );
  select count(*), max(attempted_at) into v_count, v_last
    from public.login_attempts where email = e and not ok and attempted_at > v_since;
  if v_count >= v_max then
    v_until := v_last + make_interval(mins => v_lock);
    if now() < v_until then
      return jsonb_build_object('locked', true,
        'retry_after_seconds', ceil(extract(epoch from (v_until - now())))::int);
    end if;
  end if;
  return jsonb_build_object('locked', false, 'retry_after_seconds', 0);
end $$;

-- Same answer whether or not the email has an account.
create or replace function public.login_lock_status(p_email text) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select public._lock_state(p_email)
$$;

create or replace function public._note_failure(p_email text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  e text := lower(trim(coalesce(p_email, '')));
  v_state jsonb;
  v_uid uuid;
  v_headers json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  v_ip text := split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', ''), ',', 1);
begin
  if e = '' or length(e) > 254 then return public._lock_state(''); end if;
  v_state := public._lock_state(e);
  if (v_state ->> 'locked')::boolean then return v_state; end if;
  -- The hook and the login page may both report one wrong password.
  if exists (select 1 from public.login_attempts where email = e and not ok and attempted_at > now() - interval '3 seconds') then
    return v_state;
  end if;

  insert into public.login_attempts (email, ok) values (e, false);
  delete from public.login_attempts where attempted_at < now() - interval '7 days';

  select u.id into v_uid from auth.users u where lower(u.email) = e limit 1;
  insert into public.login_history (user_id, tenant_id, signed_in_at, ip, user_agent, event, email_attempted)
  values (v_uid,
          (select p.active_tenant_id from public.profiles p where p.id = v_uid),
          clock_timestamp(), nullif(trim(v_ip), ''), left(v_headers ->> 'user-agent', 300),
          'failed_attempt', e);

  v_state := public._lock_state(e);
  if (v_state ->> 'locked')::boolean then
    insert into public.login_history (user_id, tenant_id, signed_in_at, ip, user_agent, event, email_attempted)
    values (v_uid,
            (select p.active_tenant_id from public.profiles p where p.id = v_uid),
            clock_timestamp(), nullif(trim(v_ip), ''), left(v_headers ->> 'user-agent', 300),
            'locked_out', e);
  end if;
  return v_state;
end $$;

create or replace function public.record_login_failure(p_email text) returns jsonb
language sql security definer set search_path to 'public' as $$
  select public._note_failure(p_email)
$$;

-- Success clears the count. Same body as 0119 plus the attempts row.
create or replace function public.record_login(p_signed_in_at timestamptz) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare
  v_headers json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  v_ip text := split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', ''), ',', 1);
begin
  if auth.uid() is null then return; end if;
  if p_signed_in_at > now() + interval '5 minutes' or p_signed_in_at < now() - interval '2 days' then return; end if;
  insert into public.login_history (user_id, tenant_id, signed_in_at, ip, user_agent)
  values (auth.uid(), public.auth_tenant_id(), p_signed_in_at, nullif(trim(v_ip), ''), left(v_headers ->> 'user-agent', 300))
  on conflict (user_id, signed_in_at) do nothing;
  if found then
    insert into public.login_attempts (email, ok)
    select lower(u.email), true from auth.users u where u.id = auth.uid();
  end if;
end $fn$;

-- Auth hook: runs inside Supabase Auth on every password check.
create or replace function public.hook_password_verification_attempt(event jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_email text;
  v_state jsonb;
begin
  select lower(u.email) into v_email from auth.users u where u.id = (event ->> 'user_id')::uuid;
  v_state := public._lock_state(v_email);
  if (v_state ->> 'locked')::boolean then
    return jsonb_build_object('decision', 'reject',
      'message', 'Too many failed attempts. Try again in ' || ceil((v_state ->> 'retry_after_seconds')::int / 60.0)::int || ' minutes.');
  end if;
  if not coalesce((event ->> 'valid')::boolean, false) then
    perform public._note_failure(v_email);
  end if;
  return jsonb_build_object('decision', 'continue');
end $$;

------------------------------------------------- sign out everywhere (event)
create or replace function public.record_security_event(p_event text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  v_headers json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  v_ip text := split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', ''), ',', 1);
begin
  if auth.uid() is null or p_event <> 'sign_out_everywhere' then return; end if;
  insert into public.login_history (user_id, tenant_id, signed_in_at, ip, user_agent, event)
  values (auth.uid(), public.auth_tenant_id(), clock_timestamp(), nullif(trim(v_ip), ''), left(v_headers ->> 'user-agent', 300), p_event);
end $$;

---------------------------------------------------------------- error log
create table if not exists public.client_errors (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid default auth.uid(),
  tenant_id  uuid,
  kind       text not null check (kind in ('error','unhandled_rejection','request_failed')),
  message    text not null,
  detail     text,
  url        text,
  status     int,
  created_at timestamptz not null default now()
);
create index if not exists client_errors_created_idx on public.client_errors (created_at desc);
alter table public.client_errors enable row level security;

drop policy if exists "signed-in log own errors" on public.client_errors;
create policy "signed-in log own errors" on public.client_errors
  for insert to authenticated
  with check (user_id = auth.uid() and (tenant_id is null or tenant_id = public.auth_tenant_id()));

drop policy if exists "admin read errors" on public.client_errors;
create policy "admin read errors" on public.client_errors
  for select to authenticated using (public.is_admin());

----------------------------------------------------------------- grants
revoke all on function public._sec_int(text,int), public._lock_state(text), public._note_failure(text) from public, anon, authenticated;
revoke all on function public.login_lock_status(text), public.record_login_failure(text) from public;
grant execute on function public.login_lock_status(text), public.record_login_failure(text) to anon, authenticated;
revoke all on function public.record_security_event(text) from public, anon;
grant execute on function public.record_security_event(text) to authenticated;
revoke all on function public.hook_password_verification_attempt(jsonb) from public, anon, authenticated;
grant execute on function public.hook_password_verification_attempt(jsonb) to supabase_auth_admin;
grant usage on schema public to supabase_auth_admin;
