-- 2680: how long a sign-in lasts (Siddharth, 22 Dec: "staff should be signed out after 15 days, admins after 30 days thats it").
-- One sign-in serves RKS, Kinetic and Fedrex, so this covers all three.
--   * Admin in every company they belong to, and Active: 30 days. Anyone else on a company's staff, an Admin who is staff in another company
--     included: 15 days. Counted from the moment they typed their password (auth.sessions.created_at); using the app does not extend it.
--   * Customers and agents (portal logins) are not in his rule: no end here, the app keeps its 8-hour idle sign-out for them.
--   * The server ends a sign-in: every 15 minutes end_old_sign_ins() deletes the sessions past their end, and a deleted session cannot get a new
--     token. The token it holds lasts up to an hour, so a changed app could go on for that long; the app itself signs out on time.
--   * The app asks sign_in_end() for the seconds left, to show the 30 and 15 minute warnings. If this file is not there, or is undone, the app
--     goes back to the 8-hour idle sign-out by itself.
-- Nothing is stored: the answer comes from the session's own start and the person's roles now, so a change of role counts at once.
-- Undo: 2680_undo.sql. Proof: 2680_proof.sql. Test: npm run test:signin

create or replace function public._sign_in_days(p_user uuid) returns integer
language sql stable security definer set search_path to 'public' as $fn$
  select case
    when p.role in ('customer', 'agent') then null
    when not exists (select 1 from public.memberships m where m.user_id = p.id and m.role not in ('customer', 'agent')) then null
    when p.status = 'Active' and not exists (select 1 from public.memberships m where m.user_id = p.id and m.role is distinct from 'admin') then 30
    else 15 end
  from public.profiles p where p.id = p_user
$fn$;
revoke all on function public._sign_in_days(uuid) from public, anon, authenticated;

-- {"days": 15 | 30 | null, "left": seconds left or null, "gone": this sign-in was already ended on the server}
create or replace function public.sign_in_end() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_u uuid := auth.uid(); v_s uuid := nullif(auth.jwt() ->> 'session_id', '')::uuid; v_at timestamptz; v_days integer;
begin
  if v_u is null or v_s is null then return jsonb_build_object('days', null, 'left', null, 'gone', false); end if;
  select created_at into v_at from auth.sessions where id = v_s and user_id = v_u;
  if v_at is null then return jsonb_build_object('days', null, 'left', null, 'gone', true); end if;
  v_days := public._sign_in_days(v_u);
  return jsonb_build_object('days', v_days, 'left', floor(extract(epoch from v_at + make_interval(days => v_days) - now())), 'gone', false);
end $fn$;
revoke all on function public.sign_in_end() from public, anon;
grant execute on function public.sign_in_end() to authenticated;

create or replace function public.end_old_sign_ins() returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare n integer;
begin
  -- the 15-day test first: it uses no lookup, so a normal run reads almost nothing
  delete from auth.sessions s where s.created_at < now() - interval '15 days'
     and s.created_at + make_interval(days => public._sign_in_days(s.user_id)) <= now();
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.end_old_sign_ins() from public, anon, authenticated;

-- 1100's register_device with one change: a device is remembered (for the email code, which is off) until that sign-in ends, not for 7 rolling
-- days, so Settings shows the true date. Portal logins keep 7 days.
create or replace function public.register_device(p_key text, p_label text, p_remember boolean default false) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ua text; d public.user_devices%rowtype; v_until timestamptz;
begin
  if auth.uid() is null or coalesce(p_key, '') = '' then return jsonb_build_object('remembered', false); end if;
  begin v_ua := left(current_setting('request.headers', true)::json ->> 'user-agent', 300); exception when others then v_ua := null; end;
  v_until := now() + coalesce(make_interval(secs => (public.sign_in_end() ->> 'left')::double precision), interval '7 days');
  insert into public.user_devices (user_id, tenant_id, device_key, label, user_agent, remembered, expires_at)
  values (auth.uid(), public.kyc_tenant(), left(p_key, 80), left(p_label, 120), v_ua, coalesce(p_remember, false), case when p_remember then v_until end)
  on conflict (user_id, device_key) do update set
    last_seen_at = now(), user_agent = coalesce(excluded.user_agent, public.user_devices.user_agent), label = coalesce(excluded.label, public.user_devices.label),
    revoked_at = case when p_remember then null else public.user_devices.revoked_at end,
    remembered = case when p_remember then true else public.user_devices.remembered end,
    expires_at = case when p_remember then v_until else public.user_devices.expires_at end;
  select * into d from public.user_devices where user_id = auth.uid() and device_key = left(p_key, 80);
  return jsonb_build_object('remembered', d.remembered and d.revoked_at is null and (d.expires_at is null or d.expires_at > now()));
end $fn$;
revoke all on function public.register_device(text, text, boolean) from public, anon;
grant execute on function public.register_device(text, text, boolean) to authenticated;

select cron.schedule('end-old-sign-ins', '*/15 * * * *', 'select public.end_old_sign_ins()');
