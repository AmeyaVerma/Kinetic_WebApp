-- A second run stops here and changes nothing; 4006_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4006 and signature = '(done)') then raise exception '4006 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 4006 (28 Dec 2026, kr/021), all companies: the 5-wrong-passwords lock could be walked round by asking the sign-in service directly instead of our login page.
-- login_check now leaves a pass (2 minutes, used once) when the password is right and the login is not locked. hook_access_token, run by the sign-in service each
-- time it gives out a login, refuses a password sign-in that has no pass, in the words of a wrong password.
-- It also notes it as a wrong password, but the sign-in service may roll that note back with the refused login, so it is no counter to rely on. Slowing down guesses
-- sent straight to the sign-in service is the work of the robot check (src/lib/captcha.ts) and of Supabase's own limit per internet address.
-- The function does nothing until it is chosen in the Supabase dashboard: Authentication > Hooks > Customize Access Token (JWT) Claims > public.hook_access_token.
-- (The dashboard's own password hook needs the Team plan; this one is in the plan we have.) An error inside it lets the person in: it must never lock everybody out.
insert into public._functions_before (migration, signature, body)
select 4006, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.login_check(text,text)']) x;

create table if not exists public.login_passes (email text primary key, given_at timestamptz not null default clock_timestamp());
alter table public.login_passes enable row level security; -- no rule: nobody reads or writes it but the two functions below
revoke all on public.login_passes from public, anon, authenticated;

do $do$
declare d text := pg_get_functiondef('public.login_check(text,text)'::regprocedure); n text;
begin
  n := replace(d, $a$    return jsonb_build_object('ok', true, 'email', v_email);$a$, $b$    insert into public.login_passes (email) values (v_email) on conflict (email) do update set given_at = clock_timestamp(); -- 4006
    return jsonb_build_object('ok', true, 'email', v_email);$b$);
  if n = d then raise exception '4006: login_check is not as expected.'; end if;
  execute n;
end $do$;

create or replace function public.hook_access_token(event jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_email text;
begin
  if coalesce(event ->> 'authentication_method', '') <> 'password' then return jsonb_build_object('claims', event -> 'claims'); end if;
  select lower(u.email) into v_email from auth.users u where u.id = (event ->> 'user_id')::uuid;
  delete from public.login_passes where email = v_email and given_at > clock_timestamp() - interval '2 minutes';
  if found then return jsonb_build_object('claims', event -> 'claims'); end if;
  perform public._note_failure(v_email);
  return jsonb_build_object('error', jsonb_build_object('http_code', 400, 'message', 'Invalid login credentials'));
exception when others then
  raise warning 'hook_access_token let a sign-in through: %', sqlerrm;
  return jsonb_build_object('claims', event -> 'claims');
end $$;
revoke all on function public.hook_access_token(jsonb) from public, anon, authenticated;
do $do$ begin if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
  grant usage on schema public to supabase_auth_admin; grant execute on function public.hook_access_token(jsonb) to supabase_auth_admin; end if; end $do$;

insert into public._functions_before (migration, signature, body) values (4006, '(done)', 'select 1');
notify pgrst, 'reload schema';
