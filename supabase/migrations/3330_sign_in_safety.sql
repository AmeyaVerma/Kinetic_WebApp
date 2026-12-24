-- 3330 (RKS audit, 25 Dec 2026): sign-in. Items F12, F36.
-- F12: a suspended login could switch the emailed sign-in code on for all three companies (an empty role passed the check). Now only an active Admin,
--      only for the open company, and not before one email has really left the ERP (otherwise nobody would receive a code). A suspended login is also
--      refused by the sign-in service itself, and its open sessions end. The same empty-role gap is closed in every other Admin and staff function.
-- F36: a stranger could lock a login by reporting failures without trying a password, and could turn a username into its email. login_check tries the
--      password in the database: only a real wrong password counts, and the email comes back only to the person who gave the right password.
--      Everyone keeps the same rule: 5 wrong passwords in 15 minutes lock for 15 minutes; an Admin can unlock.

-- 1. sign-in code: per company
create or replace function public.set_require_otp(p_on boolean) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public.is_admin() or not public.is_company_admin(v_t) then
    raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(p_on, false) and not exists (select 1 from public.notification_outbox o where o.channel = 'email' and o.sent_at is not null) then
    raise exception 'No email has left the ERP yet, so nobody could receive a sign-in code. Connect the email sender first.' using errcode = 'restrict_violation';
  end if;
  insert into public.security_settings (key, value, updated_at, updated_by) values ('require_otp:' || v_t, to_jsonb(coalesce(p_on, false)), now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  perform public.audit_event('UPDATE', 'security_settings', v_t, jsonb_build_object('require_otp', coalesce(p_on, false)));
end $$;
revoke all on function public.set_require_otp(boolean) from public, anon;
grant execute on function public.set_require_otp(boolean) to authenticated, service_role;

create or replace function public.otp_enabled() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value)::text = 'true' from public.security_settings where key = 'require_otp:' || public.auth_tenant_id()),
                  (select (value)::text = 'true' from public.security_settings where key = 'require_otp'), false)
$$;

-- 2. the same gap everywhere else: a signed-in person with no role here (suspended, or not a member of the company) is not an Admin and not staff.
--    Work the ERP does by itself (nobody signed in) goes on exactly as before.
create or replace function public.is_staff() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.auth_role() in ('admin','staff','ops','finance','sales','mnr','hr','documentation','management'), case when auth.uid() is not null then false end)
$$;
create or replace function public.is_staff_writer() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.auth_role() in ('admin','staff','ops','finance','sales','mnr','hr','documentation'), case when auth.uid() is not null then false end)
$$;
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.auth_role() = 'admin' and exists (select 1 from public.profiles where id = auth.uid() and status = 'Active'), case when auth.uid() is not null then false end)
$$;
do $x$
declare r record; n int := 0; a constant text := $a$public.auth_role() <> 'admin'$a$; b constant text := $b$coalesce(public.auth_role(), case when auth.uid() is not null then '-' end) <> 'admin'$b$;
begin
  for r in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and position(a in p.prosrc) > 0 loop
    execute replace(pg_get_functiondef(r.oid), a, b); n := n + 1;
  end loop;
  if n < 30 then raise exception '3330: only % Admin functions found, 39 expected', n; end if;
end $x$;

-- 3. suspended = refused by the sign-in service too; made active again = let in again
create or replace function public.tg_profile_signin_ban() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status is not distinct from old.status then return null; end if;
  if new.status = 'Suspended' then
    update auth.users set banned_until = '2999-12-31 00:00:00+00' where id = new.id;
    delete from auth.refresh_tokens where user_id = new.id::text;
    delete from auth.sessions where user_id = new.id;
  elsif old.status = 'Suspended' then
    update auth.users set banned_until = null where id = new.id;
  end if;
  return null;
end $$;
revoke all on function public.tg_profile_signin_ban() from public, anon, authenticated;
drop trigger if exists zz_profile_signin_ban on public.profiles;
create trigger zz_profile_signin_ban after update of status on public.profiles for each row execute function public.tg_profile_signin_ban();

-- 4. the password check of the sign-in page
create or replace function public.login_check(p_identifier text, p_password text) returns jsonb
language plpgsql volatile security definer set search_path to 'public', 'extensions' as $$
declare v_id text := lower(trim(coalesce(p_identifier, ''))); v_email text; v_hash text; v_state jsonb;
        h json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json); v_ip text;
begin
  if v_id = '' or length(v_id) > 254 or coalesce(p_password, '') = '' or length(p_password) > 200 then return jsonb_build_object('ok', false); end if;
  v_ip := nullif(trim(split_part(coalesce(h ->> 'cf-connecting-ip', h ->> 'x-forwarded-for', ''), ',', 1)), '');
  -- one address guessing at many logins
  if v_ip is not null and (select count(*) from public.login_history l where l.ip = v_ip and l.event = 'failed_attempt' and l.signed_in_at > now() - interval '15 minutes') >= 40 then
    return jsonb_build_object('ok', false, 'locked', true, 'retry_after_seconds', 900);
  end if;
  if position('@' in v_id) > 0 then v_email := v_id;
  else select lower(p.email) into v_email from public.profiles p where lower(p.username) = v_id limit 1; end if;
  -- one at a time per login, so parallel guesses are all counted
  perform pg_advisory_xact_lock(hashtextextended('login_check:' || coalesce(v_email, v_id), 0));
  v_state := public._lock_state(coalesce(v_email, v_id));
  if (v_state ->> 'locked')::boolean then return v_state || jsonb_build_object('ok', false); end if;
  select u.encrypted_password into v_hash from auth.users u where lower(u.email) = v_email limit 1;
  -- an unknown login takes the same time to answer as a wrong password
  if extensions.crypt(p_password, coalesce(nullif(v_hash, ''), '$2a$10$7EqJtq98hPqEX7fNZaFWoOhi5yYw0dXj7YkFZ1n0m2pVb8Gm0a1e6')) = v_hash then
    return jsonb_build_object('ok', true, 'email', v_email);
  end if;
  return public._note_failure(coalesce(v_email, v_id)) || jsonb_build_object('ok', false);
end $$;
revoke all on function public.login_check(text, text) from public;
grant execute on function public.login_check(text, text) to anon, authenticated, service_role;

do $x$
declare d text := pg_get_functiondef('public._note_failure(text)'::regprocedure);
        a constant text := $a$  if exists (select 1 from public.login_attempts where email = e and not ok and attempted_at > now() - interval '3 seconds') then
    return v_state;
  end if;
$a$;
        ip constant text := $a$coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', '')$a$;
begin
  if length(d) - length(replace(d, a, '')) <> length(a) or position(ip in d) = 0 then raise exception '3330: _note_failure is not as expected'; end if;
  -- the address the network vouches for comes first; the other header can be typed by the caller, which would get round the limit per address above
  d := replace(d, ip, $b$coalesce(v_headers ->> 'cf-connecting-ip', v_headers ->> 'x-forwarded-for', '')$b$);
  execute replace(d, a, E'  -- 3330: only login_check calls this, after a real wrong password, so every one counts\n');
end $x$;

-- nobody outside the database can report a failure, ask for a lock or turn a username into an email any more
revoke all on function public.record_login_failure(text) from public, anon, authenticated;
revoke all on function public.resolve_login(text) from public, anon, authenticated;
revoke all on function public.login_lock_status(text) from public, anon, authenticated;
