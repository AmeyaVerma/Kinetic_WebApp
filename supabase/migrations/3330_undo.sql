-- undo 3330
drop trigger if exists zz_profile_signin_ban on public.profiles;
drop function if exists public.tg_profile_signin_ban();
update auth.users u set banned_until = null where banned_until = '2999-12-31 00:00:00+00';
grant execute on function public.record_login_failure(text) to anon, authenticated;
grant execute on function public.resolve_login(text) to anon, authenticated;
grant execute on function public.login_lock_status(text) to anon, authenticated;
drop function if exists public.login_check(text, text);
do $x$
declare d text := pg_get_functiondef('public._note_failure(text)'::regprocedure); r record;
        a constant text := $a$public.auth_role() <> 'admin'$a$; b constant text := $b$coalesce(public.auth_role(), case when auth.uid() is not null then '-' end) <> 'admin'$b$;
begin
  d := replace(d, $b$coalesce(v_headers ->> 'cf-connecting-ip', v_headers ->> 'x-forwarded-for', '')$b$, $a$coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', '')$a$);
  execute replace(d, E'  -- 3330: only login_check calls this, after a real wrong password, so every one counts\n', $a$  if exists (select 1 from public.login_attempts where email = e and not ok and attempted_at > now() - interval '3 seconds') then
    return v_state;
  end if;
$a$);
  for r in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and position(b in p.prosrc) > 0 loop
    execute replace(pg_get_functiondef(r.oid), b, a);
  end loop;
end $x$;
create or replace function public.is_staff() returns boolean language sql stable security definer set search_path to 'public' as $$ select public.auth_role() in ('admin','staff','ops','finance','sales','mnr','hr','documentation','management') $$;
create or replace function public.is_staff_writer() returns boolean language sql stable security definer set search_path to 'public' as $$ select public.auth_role() in ('admin','staff','ops','finance','sales','mnr','hr','documentation') $$;
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() = 'admin'
     and exists (select 1 from public.profiles
                  where id = auth.uid() and status = 'Active')
$$;
CREATE OR REPLACE FUNCTION public.set_require_otp(p_on boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege'; end if;
  insert into public.security_settings (key, value, updated_at) values ('require_otp', to_jsonb(coalesce(p_on, false)), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $function$;
create or replace function public.otp_enabled() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value)::text = 'true' from public.security_settings where key = 'require_otp'), false)
$$;
