-- Undo 2680: no server end any more; the app falls back to the 8-hour idle sign-out for everyone by itself. Sessions already ended stay ended.
select cron.unschedule(jobid) from cron.job where jobname = 'end-old-sign-ins';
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
update public.user_devices set expires_at = least(expires_at, now() + interval '7 days') where remembered and expires_at > now() + interval '7 days';
drop function if exists public.end_old_sign_ins();
drop function if exists public.sign_in_end();
drop function if exists public._sign_in_days(uuid);
