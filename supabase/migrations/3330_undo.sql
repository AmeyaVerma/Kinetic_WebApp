-- undo 3330
drop trigger if exists zz_profile_signin_ban on public.profiles;
drop function if exists public.tg_profile_signin_ban();
update auth.users u set banned_until = null where banned_until = '2999-12-31 00:00:00+00';
grant execute on function public.record_login_failure(text) to anon, authenticated;
grant execute on function public.resolve_login(text) to anon, authenticated;
grant execute on function public.login_lock_status(text) to anon, authenticated;
drop function if exists public.login_check(text, text);
do $x$
declare d text := pg_get_functiondef('public._note_failure(text)'::regprocedure); f text;
begin
  execute replace(d, E'  -- 3330: only login_check calls this, after a real wrong password, so every one counts\n', $a$  if exists (select 1 from public.login_attempts where email = e and not ok and attempted_at > now() - interval '3 seconds') then
    return v_state;
  end if;
$a$);
  foreach f in array array['public.set_phone_notifications(boolean,boolean)', 'public.soa_admin()', 'public.soa_admin(text)', 'public.override_release(uuid,uuid,text)',
                           'public.log_monthly_export(date,text,integer)', 'public.mark_booking_test(uuid,boolean,text,boolean)', 'public.set_person_status(uuid,text)'] loop
    execute replace(pg_get_functiondef(f::regprocedure), $b$public.auth_role() is distinct from 'admin'$b$, $a$public.auth_role() <> 'admin'$a$);
  end loop;
end $x$;
create or replace function public.set_require_otp(p_on boolean) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() is distinct from 'admin' then raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege'; end if;
  insert into public.security_settings (key, value, updated_at) values ('require_otp', to_jsonb(coalesce(p_on, false)), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;
create or replace function public.otp_enabled() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select (value)::text = 'true' from public.security_settings where key = 'require_otp'), false)
$$;
