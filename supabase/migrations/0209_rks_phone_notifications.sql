-- 0209: RKS phone notifications (Web Push). Brief: docs/briefs/MOBILE_AND_PUSH.md, Part 2.
-- What is here: device subscriptions, a queue that doubles as the "sent once" log, the Admin switch (starts ON for test users only),
-- one server function that finds new alerts / mentions / tasks for each subscribed person (it REUSES rks_alerts(), no second copy of the rules),
-- and a cron job every 2 minutes that scans and then wakes the Edge Function `push-send`, which does the real sending.
-- Notification text carries no money, customer names or other private detail (see _push_collect). RKS only; Kinetic is untouched.

create extension if not exists pg_net;

------------------------------------------------------------ 1. who has the Admin switch on
insert into public.security_settings (key, value) values ('phone_notifications', '{"on": true, "test_only": true}'::jsonb) on conflict (key) do nothing;

create or replace function public._is_test_user(p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.profiles p where p.id = p_user and p.email ilike '%@kinetic-test.example')
$$;
revoke all on function public._is_test_user(uuid) from public, anon, authenticated;

create or replace function public.set_phone_notifications(p_on boolean, p_test_only boolean) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change this.' using errcode = 'insufficient_privilege'; end if;
  insert into public.security_settings (key, value, updated_at, updated_by) values ('phone_notifications', jsonb_build_object('on', coalesce(p_on, false), 'test_only', coalesce(p_test_only, true)), now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
  perform public.audit_event('UPDATE', 'security_settings', public.auth_tenant_id(), jsonb_build_object('phone_notifications', jsonb_build_object('on', coalesce(p_on, false), 'test_only', coalesce(p_test_only, true))));
end $$;
revoke all on function public.set_phone_notifications(boolean, boolean) from public, anon;
grant execute on function public.set_phone_notifications(boolean, boolean) to authenticated;

------------------------------------------------------------ 2. device subscriptions (own rows only; an Admin can see everyone's, never the keys)
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device_key text,
  label text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  baselined_at timestamptz
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists "read own or admin subscriptions" on public.push_subscriptions;
create policy "read own or admin subscriptions" on public.push_subscriptions for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (user_id = auth.uid() or (select public.auth_role()) = 'admin'));
-- no insert, update or delete policy: a device is saved only by push_subscribe and removed only by push_unsubscribe (own rows)
revoke all on public.push_subscriptions from anon, authenticated;
grant select (id, tenant_id, user_id, device_key, label, created_at, last_used_at) on public.push_subscriptions to authenticated;
-- audited by hand below (the generic row trigger would copy the keys into the audit trail)

create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_label text, p_device_key text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_ten is null or not public.is_rks_tenant(v_ten) then raise exception 'Phone notifications are for RKS staff.' using errcode = 'insufficient_privilege'; end if;
  if public.auth_role() in ('customer', 'agent') then raise exception 'Phone notifications are for RKS staff.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_endpoint), '') = '' or p_endpoint !~ '^https://' or length(p_endpoint) > 1000 or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then raise exception 'That device could not be saved.' using errcode = 'check_violation'; end if;
  insert into public.push_subscriptions (tenant_id, user_id, endpoint, p256dh, auth, device_key, label)
  values (v_ten, auth.uid(), p_endpoint, left(p_p256dh, 200), left(p_auth, 100), left(p_device_key, 80), left(p_label, 80))
  on conflict (endpoint) do update set tenant_id = excluded.tenant_id, user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device_key = excluded.device_key, label = excluded.label,
    baselined_at = case when public.push_subscriptions.user_id = excluded.user_id then public.push_subscriptions.baselined_at else null end;
  perform public.audit_event('INSERT', 'push_subscriptions', auth.uid(), jsonb_build_object('device', left(coalesce(p_label, 'Device'), 80)));
end $$;
revoke all on function public.push_subscribe(text, text, text, text, text) from public, anon;
grant execute on function public.push_subscribe(text, text, text, text, text) to authenticated;

create or replace function public.push_unsubscribe(p_endpoint text) returns void
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is null then return; end if;
  delete from public.push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint;
  if found then perform public.audit_event('DELETE', 'push_subscriptions', auth.uid(), jsonb_build_object('removed', 'one device')); end if;
end $$;
revoke all on function public.push_unsubscribe(text) from public, anon;
grant execute on function public.push_unsubscribe(text) to authenticated;

-- "Log out and forget this device" and "Log out everywhere" also remove the phone subscriptions (the older bodies are kept as they were)
create or replace function public.forget_device(p_key text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if auth.uid() is null then return; end if;
  delete from public.user_devices where user_id = auth.uid() and device_key = left(p_key, 80);
  delete from public.push_subscriptions where user_id = auth.uid() and device_key = left(p_key, 80);
  perform public.log_security_event('device_forgotten');
end $fn$;
revoke all on function public.forget_device(text) from public, anon;
grant execute on function public.forget_device(text) to authenticated;

create or replace function public.revoke_all_devices() returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  if auth.uid() is null then return; end if;
  delete from public.user_devices where user_id = auth.uid();
  delete from public.push_subscriptions where user_id = auth.uid();
  perform public.log_security_event('sign_out_everywhere');
end $fn$;
revoke all on function public.revoke_all_devices() from public, anon;
grant execute on function public.revoke_all_devices() to authenticated;

------------------------------------------------------------ 3. the queue (also the "sent once each" log: one row per person and alert)
create table if not exists public.push_queue (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  user_id uuid not null,
  ref_key text not null,
  kind text not null,
  title text not null,
  body text,
  url text not null default '/',
  status text not null default 'Queued' check (status in ('Queued', 'Sent', 'Failed', 'Skipped')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (user_id, ref_key)
);
create index if not exists push_queue_status_idx on public.push_queue (status, created_at);
alter table public.push_queue enable row level security;
drop policy if exists "admin reads push queue" on public.push_queue;
create policy "admin reads push queue" on public.push_queue for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
revoke all on public.push_queue from anon, authenticated;
grant select on public.push_queue to authenticated;

-- the existing outbox gets a third channel so every send is logged in one place (I13)
alter table public.notification_outbox drop constraint if exists notification_outbox_channel_check;
alter table public.notification_outbox add constraint notification_outbox_channel_check check (channel in ('email', 'whatsapp', 'push'));

-- private settings for the sender (the cron key); no policies, so only the server reads it
create table if not exists public.push_config (key text primary key, value text not null);
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;
insert into public.push_config (key, value) values ('cron_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) on conflict (key) do nothing;
insert into public.push_config (key, value) values ('function_url', 'https://blqmdglrfejfketjldvj.supabase.co/functions/v1/push-send') on conflict (key) do nothing;

------------------------------------------------------------ 4. what to send for one person (reuses rks_alerts(); the text carries no private detail)
create or replace function public._push_collect(p_user uuid, p_ten uuid, p_status text) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare n integer := 0; c integer;
begin
  -- act as that person for the alert rules (role, company, their own switches)
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  insert into public.push_queue (tenant_id, user_id, ref_key, kind, title, body, url, status)
  select p_ten, p_user, regexp_replace(a.ref_key, '-\d{4}-\d{2}-\d{2}$', ''), a.kind,
         case a.kind when 'approval_waiting' then 'Approval waiting' else a.title end,
         case a.kind when 'approval_waiting' then 'Open the app to decide' when 'invoice_unpaid' then 'Open the app for the details' when 'zoho_failed' then 'Open the app for the details' when 'quote_expiring' then 'Open the app for the details' else null end,
         coalesce(a.link, '/'), p_status
    from public.rks_alerts() a
  on conflict (user_id, ref_key) do nothing;
  get diagnostics c = row_count; n := n + c;
  insert into public.push_queue (tenant_id, user_id, ref_key, kind, title, body, url, status)
  select p_ten, p_user, 'nt-' || x.id, x.type,
         x.title,
         case x.type when 'work_assigned' then left(coalesce(x.body, ''), 80) else 'Open the app to read it' end,
         coalesce(x.link, '/'), p_status
    from public.notifications x
   where x.user_id = p_user and x.tenant_id = p_ten and x.type in ('mention', 'work_assigned', 'work_due_soon', 'work_overdue') and x.created_at > now() - interval '30 days'
  on conflict (user_id, ref_key) do nothing;
  get diagnostics c = row_count; n := n + c;
  return n;
end $$;
revoke all on function public._push_collect(uuid, uuid, text) from public, anon, authenticated;

create or replace function public.push_scan() returns integer
language plpgsql security definer set search_path to 'public' as $$
declare s jsonb; r record; total integer := 0;
begin
  select value into s from public.security_settings where key = 'phone_notifications';
  if coalesce((s ->> 'on')::boolean, false) = false then return 0; end if;
  for r in
    select distinct ps.user_id, ps.tenant_id from public.push_subscriptions ps
      join public.profiles p on p.id = ps.user_id and p.status = 'Active'
      join public.memberships m on m.user_id = ps.user_id and m.tenant_id = ps.tenant_id and m.role not in ('customer', 'agent')
     where public.is_rks_tenant(ps.tenant_id) and (coalesce((s ->> 'test_only')::boolean, true) = false or public._is_test_user(ps.user_id))
  loop
    if exists (select 1 from public.push_subscriptions ps where ps.user_id = r.user_id and ps.baselined_at is null) then
      -- a device just turned on: what already exists is marked as seen, so only NEW things are sent
      perform public._push_collect(r.user_id, r.tenant_id, 'Skipped');
      update public.push_subscriptions set baselined_at = now() where user_id = r.user_id and baselined_at is null;
    else
      total := total + public._push_collect(r.user_id, r.tenant_id, 'Queued');
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  return total;
end $$;
revoke all on function public.push_scan() from public, anon, authenticated;

-- the cron job: scan, then wake the sender if anything is waiting (pg_net posts without waiting for the answer)
create or replace function public.push_run() returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_url text; v_key text;
begin
  perform public.push_scan();
  if not exists (select 1 from public.push_queue where status = 'Queued' and attempts < 3) then return; end if;
  select value into v_url from public.push_config where key = 'function_url';
  select value into v_key from public.push_config where key = 'cron_key';
  perform net.http_post(url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-key', v_key), body := '{}'::jsonb);
end $$;
revoke all on function public.push_run() from public, anon, authenticated;

do $do$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'push-run';
    perform cron.schedule('push-run', '*/2 * * * *', 'select public.push_run()');
  end if;
end $do$;
