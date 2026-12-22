do $$ begin create role authenticated; exception when others then null; end $$; do $$ begin create role anon; exception when others then null; end $$;
create schema auth; create schema cron;
create table auth.sessions (id uuid primary key, user_id uuid, created_at timestamptz default now());
create table auth.refresh_tokens (session_id uuid references auth.sessions on delete cascade);
create function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
create table cron.job (jobid serial, jobname text unique, schedule text, command text, active boolean default true);
create function cron.schedule(a text, b text, c text) returns int language sql as $$ insert into cron.job (jobname, schedule, command) values (a, b, c) on conflict (jobname) do update set schedule = b, command = c returning jobid $$;
create function cron.unschedule(j int) returns boolean language sql as $$ delete from cron.job where jobid = j returning true $$;
create table public.profiles (id uuid primary key, role text, status text default 'Active');
create table public.memberships (tenant_id int, user_id uuid, role text);
create function public.kyc_tenant() returns uuid language sql stable as $$ select null::uuid $$;
create table public.user_devices (id uuid primary key default gen_random_uuid(), user_id uuid not null, tenant_id uuid, device_key text not null, label text, user_agent text,
  remembered boolean not null default false, created_at timestamptz not null default now(), last_seen_at timestamptz not null default now(), expires_at timestamptz, revoked_at timestamptz, unique (user_id, device_key));

-- 1 Admin in two companies, 2 staff, 3 Admin in one and staff in another, 4 suspended Admin, 5 customer, 6 agent, 7 nobody's
create function public.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-00000000000' || n)::uuid $$;
insert into public.profiles select u(n), r, case n when 4 then 'Suspended' else 'Active' end from unnest(array['admin', 'staff', 'admin', 'admin', 'customer', 'agent', null]) with ordinality x(r, n0), lateral (select n0::int n) y;
insert into public.memberships values (1, u(1), 'admin'), (2, u(1), 'admin'), (1, u(2), 'staff'), (1, u(3), 'admin'), (2, u(3), 'staff'), (1, u(4), 'admin');
\i supabase/migrations/2680_sign_in_15_30_days.sql
\i supabase/migrations/2680_sign_in_15_30_days.sql
\i supabase/migrations/2680_proof.sql
grant usage on schema public, auth to authenticated;

create function public.s(p_user int, p_age interval) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid(); begin
  insert into auth.sessions values (v, u(p_user), now() - p_age); insert into auth.refresh_tokens values (v);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', u(p_user), 'session_id', v)::text, false); return v; end $$;
create function public.t_is(p_what text, p_got text, p_want text) returns void language plpgsql as $$
begin if p_got is distinct from p_want then raise exception '%: got %, wanted %', p_what, p_got, p_want; end if; end $$;
create function public.left_h() returns text language sql as $$ select round((sign_in_end() ->> 'left')::numeric / 3600)::text $$;
create function public.dev_d() returns text language sql as $$ select round(extract(epoch from expires_at - now()) / 86400)::text from public.user_devices where user_id = auth.uid() and device_key = 'dev' $$;

do $$ begin
  perform s(1, '0'); perform t_is('Admin', left_h(), '720'); perform register_device('dev', 'x', true); perform t_is('Admin device', dev_d(), '30');
  perform s(1, '20 days'); perform t_is('Admin day 20', left_h(), '240'); perform register_device('dev', 'x', true); perform t_is('no rolling', dev_d(), '10');
  perform s(2, '0'); perform t_is('staff', left_h(), '360'); perform register_device('dev', 'x', true); perform t_is('staff device', dev_d(), '15');
  perform s(3, '0'); perform t_is('Admin here, staff there', sign_in_end() ->> 'days', '15');
  perform s(4, '0'); perform t_is('suspended Admin', sign_in_end() ->> 'days', '15');
  perform s(5, '0'); perform t_is('customer', sign_in_end() ->> 'days', null); perform t_is('customer left', left_h(), null); perform register_device('dev', 'x', true); perform t_is('customer device', dev_d(), '7');
  perform s(6, '0'); perform t_is('agent', sign_in_end() ->> 'days', null);
  -- someone else's session, and one that is not there any more
  perform s(1, '0'); perform set_config('request.jwt.claims', jsonb_build_object('sub', u(2), 'session_id', auth.jwt() ->> 'session_id')::text, false); perform t_is('not theirs', sign_in_end() ->> 'gone', 'true');
  perform set_config('request.jwt.claims', '', false); perform t_is('nobody signed in', sign_in_end() ->> 'gone', 'false');
  -- the end, on the server
  delete from auth.sessions;
  perform s(1, '29 days 23 hours'); perform s(1, '30 days 1 minute'); perform s(2, '14 days 23 hours'); perform s(2, '15 days 1 minute'); perform s(3, '16 days'); perform s(5, '90 days'); perform s(6, '90 days'); perform s(7, '90 days');
  perform t_is('ended', end_old_sign_ins()::text, '3'); perform t_is('ended once', end_old_sign_ins()::text, '0');
  perform t_is('left over', (select string_agg(right(user_id::text, 1), '' order by user_id) from auth.sessions), '12567');
  perform t_is('refresh tokens go too', (select count(*)::text from auth.refresh_tokens), '5');
  -- an Admin made staff on day 20 is over at once
  delete from auth.sessions; perform s(1, '20 days'); update memberships set role = 'staff' where user_id = u(1) and tenant_id = 2;
  perform t_is('made staff', ((sign_in_end() ->> 'left')::numeric < 0)::text, 'true'); perform t_is('made staff, ended', end_old_sign_ins()::text, '1'); perform t_is('and says so', sign_in_end() ->> 'gone', 'true');
end $$;

set role authenticated;
select public.sign_in_end() is not null;
do $$ begin perform public.end_old_sign_ins(); raise exception 'anyone can end sign-ins'; exception when insufficient_privilege then null; end $$;
reset role;
\i supabase/migrations/2680_undo.sql
do $$ begin
  if to_regprocedure('public.sign_in_end()') is not null or exists (select 1 from cron.job) then raise exception 'undo left something'; end if;
  perform public.s(1, '0'); perform public.register_device('dev2', 'x', true);
  if (select expires_at from public.user_devices where device_key = 'dev2') > now() + interval '7 days' then raise exception 'undo: not 7 days'; end if;
end $$;
select 'signin-db ok';
