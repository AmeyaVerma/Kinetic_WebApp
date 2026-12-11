-- 0700 (login code by email): one-time sign-in codes, an app-level "verified this session" record, and each person's choice of how they get the code. NOT APPLIED.
-- Ships OFF: nothing changes until security_settings.login_email_otp = true. The code is made here, mailed by the login-otp edge function, checked here.
-- Codes are stored hashed (sha256 with the user id), live 10 minutes, allow 5 wrong tries, and work once. The plain code is returned only to the service role.

create table if not exists public.login_otp_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  code_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  tries int not null default 0,
  used_at timestamptz
);
create index if not exists login_otp_codes_user_idx on public.login_otp_codes (user_id, created_at desc);
alter table public.login_otp_codes enable row level security;  -- no policies: only the functions below touch it

create table if not exists public.login_otp_sessions (   -- "this sign-in has entered its code"
  user_id uuid not null,
  session_id text not null,
  verified_at timestamptz not null default now(),
  primary key (user_id, session_id)
);
alter table public.login_otp_sessions enable row level security;

create table if not exists public.login_otp_events (     -- sent, wrong, verified, skipped because no sender is connected
  id bigserial primary key,
  at timestamptz not null default now(),
  user_id uuid,
  event text not null,
  detail text
);
alter table public.login_otp_events enable row level security;
drop policy if exists loe_admin_read on public.login_otp_events;
create policy loe_admin_read on public.login_otp_events for select to authenticated using (public.is_admin());

create table if not exists public.login_code_prefs (     -- how I get my sign-in code
  user_id uuid primary key default auth.uid(),
  method text not null default 'email' check (method in ('email', 'authenticator', 'phone')),
  updated_at timestamptz not null default now()
);
alter table public.login_code_prefs enable row level security;
drop policy if exists lcp_own on public.login_code_prefs;
create policy lcp_own on public.login_code_prefs for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and method <> 'phone');

insert into public.security_settings (key, value) values ('login_email_otp', 'false'::jsonb) on conflict (key) do nothing;

create or replace function public._login_otp_on() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value #>> '{}')::boolean from public.security_settings where key = 'login_email_otp'), false)
$$;

create or replace function public._login_method(p_user uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce((select method from public.login_code_prefs where user_id = p_user), 'email')
$$;

-- what the app should ask for right now: 'none' | 'email' | 'authenticator'
create or replace function public.login_otp_needed() returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare v_u uuid := auth.uid(); v_s text := auth.jwt() ->> 'session_id'; v_m text;
begin
  if v_u is null or not public._login_otp_on() then return 'none'; end if;
  v_m := public._login_method(v_u);
  if v_m = 'authenticator' then return 'authenticator'; end if;
  if exists (select 1 from public.login_otp_sessions where user_id = v_u and session_id = coalesce(v_s, '') and verified_at > now() - interval '12 hours') then return 'none'; end if;
  return 'email';
end $$;
revoke all on function public.login_otp_needed() from public, anon;
grant execute on function public.login_otp_needed() to authenticated;

-- used by RLS (0701): true when no code is needed, or this sign-in has entered it
create or replace function public.login_code_ok() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select case
    when auth.uid() is null then true
    when not public._login_otp_on() then true
    when public._login_method(auth.uid()) = 'authenticator' then coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    else exists (select 1 from public.login_otp_sessions where user_id = auth.uid() and session_id = coalesce(auth.jwt() ->> 'session_id', '') and verified_at > now() - interval '12 hours')
  end
$$;
revoke all on function public.login_code_ok() from public, anon;
grant execute on function public.login_code_ok() to authenticated;

-- service role only (the edge function): make a code. Max 1 per 30 seconds and 6 per hour per person.
create or replace function public.login_otp_issue(p_user uuid) returns text
language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare v_code text;
begin
  if (select count(*) from public.login_otp_codes where user_id = p_user and created_at > now() - interval '30 seconds') > 0 then raise exception 'Wait a moment before asking for another code.' using errcode = 'restrict_violation'; end if;
  if (select count(*) from public.login_otp_codes where user_id = p_user and created_at > now() - interval '1 hour') >= 6 then raise exception 'Too many codes asked for. Try again in an hour.' using errcode = 'restrict_violation'; end if;
  v_code := lpad(((('x' || encode(gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  update public.login_otp_codes set used_at = now() where user_id = p_user and used_at is null;  -- an older code stops working
  insert into public.login_otp_codes (user_id, code_hash) values (p_user, encode(digest(v_code || ':' || p_user::text, 'sha256'), 'hex'));
  insert into public.login_otp_events (user_id, event) values (p_user, 'code_made');
  return v_code;
end $$;
revoke all on function public.login_otp_issue(uuid) from public, anon, authenticated;
grant execute on function public.login_otp_issue(uuid) to service_role;

create or replace function public.login_otp_log(p_user uuid, p_event text, p_detail text default null) returns void
language sql security definer set search_path to 'public' as $$ insert into public.login_otp_events (user_id, event, detail) values (p_user, p_event, p_detail) $$;
revoke all on function public.login_otp_log(uuid, text, text) from public, anon, authenticated;
grant execute on function public.login_otp_log(uuid, text, text) to service_role;

-- the person enters the code: returns {ok, reason}. A wrong code adds one try; the 5th wrong one closes the code.
create or replace function public.login_otp_check(p_code text) returns jsonb
language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare v_u uuid := auth.uid(); r public.login_otp_codes%rowtype; v_s text := coalesce(auth.jwt() ->> 'session_id', '');
begin
  if v_u is null then return jsonb_build_object('ok', false, 'reason', 'Sign in first.'); end if;
  select * into r from public.login_otp_codes where user_id = v_u and used_at is null order by created_at desc limit 1;
  if r.id is null or r.expires_at < now() then return jsonb_build_object('ok', false, 'reason', 'That code has expired. Ask for a new one.'); end if;
  if r.tries >= 5 then update public.login_otp_codes set used_at = now() where id = r.id; return jsonb_build_object('ok', false, 'reason', 'Too many wrong tries. Ask for a new code.'); end if;
  if r.code_hash = encode(digest(trim(coalesce(p_code, '')) || ':' || v_u::text, 'sha256'), 'hex') then
    update public.login_otp_codes set used_at = now() where id = r.id;
    insert into public.login_otp_sessions (user_id, session_id) values (v_u, v_s) on conflict (user_id, session_id) do update set verified_at = now();
    insert into public.login_otp_events (user_id, event) values (v_u, 'verified');
    return jsonb_build_object('ok', true);
  end if;
  update public.login_otp_codes set tries = tries + 1 where id = r.id;
  insert into public.login_otp_events (user_id, event) values (v_u, 'wrong_code');
  return jsonb_build_object('ok', false, 'reason', 'That code is not right.' || case when r.tries + 1 >= 5 then ' No tries left: ask for a new code.' else '' end);
end $$;
revoke all on function public.login_otp_check(text) from public, anon;
grant execute on function public.login_otp_check(text) to authenticated;
