-- SQL 1890 on a bare local Postgres with stand-ins for Supabase (roles, auth_tenant_id, is_admin, net.http_post).
--   bash tests/zoho/bank-feed-db.sh   (starts nothing itself: needs a local Postgres; see the .sh)
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create table public.tenants (id uuid primary key);
create table public.zoho_connections (tenant_id uuid primary key, connected boolean);
create or replace function public.auth_tenant_id() returns uuid language sql stable as $$ select nullif(current_setting('t.tenant', true), '')::uuid $$;
create or replace function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('t.admin', true), '') = 'yes' $$;
create schema cron;
create table cron.job (jobid bigint, jobname text);
create or replace function cron.unschedule(bigint) returns boolean language sql as $$ select true $$;
create schema net;
create table net.calls (url text, headers jsonb, body jsonb);
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.calls values (url, headers, body); select 1::bigint $$;
grant usage on schema net to public; grant all on net.calls to public;
insert into public.tenants values ('1aca8f16-a17c-4a99-96a9-a67302d0a430'), ('346b813c-572d-487a-ba55-e800f04753fd');
insert into public.zoho_connections values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', true), ('346b813c-572d-487a-ba55-e800f04753fd', true);

\i supabase/migrations/1890_zoho_bank_feed.sql
\i supabase/migrations/1890_proof.sql

create temp table results (name text, ok boolean);
grant all on results to public;
\set rks '''1aca8f16-a17c-4a99-96a9-a67302d0a430'''
\set kin '''346b813c-572d-487a-ba55-e800f04753fd'''

-- off: the tick sends nothing
insert into results select 'tick does nothing while off', public.zoho_bank_feed_tick() = 0;
update public.zoho_bank_feed_config set value = 'on' where key = 'enabled';
insert into results select 'tick sends one call', public.zoho_bank_feed_tick() = 1;
insert into results select 'for RKS only (Kinetic connected but not in tenants)', (select count(*) from net.calls) = 1 and (select body->>'tenant_id' from net.calls) = :rks and (select headers ? 'x-feed-key' from net.calls);

-- runs: first is deep, a second while it runs is refused
insert into results select 'first run is deep', (public.zoho_bank_run_start(:rks, false))->>'kind' = 'deep';
insert into results select 'no second run while one runs', public.zoho_bank_run_start(:rks, false) is null;
insert into results select 'no run for Kinetic', public.zoho_bank_run_start(:kin, false) is null;
insert into results select 'tick skips while running', public.zoho_bank_feed_tick() = 0;

-- ingest: two accounts, three lines
select public.zoho_bank_ingest(:rks,
  '[{"account_id":"A1","name":"ICICI CA","account_type":"bank","currency":"INR","balance":1000,"bank_balance":1200,"uncategorized":2,"is_active":true,"fingerprint":"f1"},
    {"account_id":"A2","name":"HDFC","account_type":"bank","currency":"INR","balance":50,"bank_balance":null,"uncategorized":0,"is_active":true,"fingerprint":"f2"}]',
  '[{"account_id":"A1","all":true,"window_from":null,"txns":[
      {"txn_id":"T1","date":"2026-12-18","amount":500,"direction":"in","status":"uncategorized","description":"NEFT ACME","payee":"","reference":"R1","currency":"INR"},
      {"txn_id":"T2","date":"2026-12-17","amount":-200,"direction":"out","status":"categorized","description":"Rent","payee":"Landlord","reference":"","currency":"INR"},
      {"txn_id":"T2","date":"2026-12-17","amount":-200,"direction":"out","status":"categorized","description":"Rent","payee":"Landlord","reference":"","currency":"INR"}]},
    {"account_id":"A2","all":true,"window_from":null,"txns":[{"txn_id":"T9","date":"2026-12-01","amount":10,"direction":"in","status":"matched","description":"","payee":"","reference":"","currency":"INR"}]}]') r \gset
insert into results select 'first ingest: 3 new lines, a duplicate in one read counted once', (:'r'::jsonb) = '{"lines_new":3,"lines_changed":0,"lines_removed":0}';
insert into results select 'amount saved positive', (select amount from public.zoho_bank_txns where txn_id = 'T2') = 200;

-- same again: nothing changes
select public.zoho_bank_ingest(:rks, '[]', '[{"account_id":"A1","all":true,"txns":[{"txn_id":"T1","date":"2026-12-18","amount":500,"direction":"in","status":"uncategorized","description":"NEFT ACME","payee":"","reference":"R1","currency":"INR"},{"txn_id":"T2","date":"2026-12-17","amount":200,"direction":"out","status":"categorized","description":"Rent","payee":"Landlord","reference":"","currency":"INR"}]}]') r \gset
insert into results select 'same read twice writes nothing', (:'r'::jsonb) = '{"lines_new":0,"lines_changed":0,"lines_removed":0}';

-- T1 matched, T2 gone from Zoho inside the window, a new line T3; window from 2026-12-17
select public.zoho_bank_ingest(:rks, '[]', '[{"account_id":"A1","all":false,"window_from":"2026-12-17","txns":[{"txn_id":"T3","date":"2026-12-19","amount":75,"direction":"in","status":"uncategorized","description":"UPI","payee":"","reference":"","currency":"INR"},{"txn_id":"T1","date":"2026-12-18","amount":500,"direction":"in","status":"matched","description":"NEFT ACME","payee":"","reference":"R1","currency":"INR"}]}]') r \gset
insert into results select 'new, changed and removed counted', (:'r'::jsonb) = '{"lines_new":1,"lines_changed":1,"lines_removed":1}';
insert into results select 'removed line kept, marked', (select removed_at is not null from public.zoho_bank_txns where txn_id = 'T2');
insert into results select 'other account untouched by the window', (select removed_at is null from public.zoho_bank_txns where txn_id = 'T9');

-- a line older than the window is not marked removed when absent
select public.zoho_bank_ingest(:rks, '[]', '[{"account_id":"A2","all":false,"window_from":"2026-12-10","txns":[]}]') r \gset
insert into results select 'line before the window stays', (select removed_at is null from public.zoho_bank_txns where txn_id = 'T9');

-- T2 comes back
select public.zoho_bank_ingest(:rks, '[]', '[{"account_id":"A1","all":false,"window_from":"2026-12-19","txns":[{"txn_id":"T2","date":"2026-12-17","amount":200,"direction":"out","status":"categorized","description":"Rent","payee":"Landlord","reference":"","currency":"INR"}]}]') r \gset
insert into results select 'a line back in Zoho is shown again', (select removed_at is null from public.zoho_bank_txns where txn_id = 'T2');

-- accounts: null fingerprint keeps the old one; an account Zoho no longer lists turns inactive
select public.zoho_bank_ingest(:rks, '[{"account_id":"A1","name":"ICICI CA","balance":1075,"bank_balance":1275,"uncategorized":2,"is_active":true,"fingerprint":null}]', '[]') r \gset
insert into results select 'null fingerprint keeps the saved one', (select fingerprint from public.zoho_bank_accounts where account_id = 'A1') = 'f1';
insert into results select 'balance updated', (select balance from public.zoho_bank_accounts where account_id = 'A1') = 1075;
insert into results select 'account no longer listed is inactive', (select not is_active from public.zoho_bank_accounts where account_id = 'A2');
do $$ begin perform public.zoho_bank_ingest('346b813c-572d-487a-ba55-e800f04753fd', '[]', '[]'); insert into results values ('ingest refuses Kinetic (raised)', false);
exception when others then insert into results values ('ingest refuses Kinetic (raised)', true); end $$;

-- finish: deep sets last_deep_at and last_full_at; next run is quick; a manual run is full
select public.zoho_bank_run_finish((select id from public.zoho_bank_feed_runs where finished_at is null), 7, null, '{}');
insert into results select 'finish records calls', public.zoho_bank_calls_today(:rks) = 7;
insert into results select 'next run is quick', (public.zoho_bank_run_start(:rks, false))->>'kind' = 'quick';
select public.zoho_bank_run_finish((select id from public.zoho_bank_feed_runs where finished_at is null), 1, 'Zoho: boom', null);
insert into results select 'failure counted', (select fail_count = 1 and last_error = 'Zoho: boom' from public.zoho_bank_feed_state);
insert into results select 'manual right after a run is refused (30 s)', public.zoho_bank_run_start(:rks, true) is null;
update public.zoho_bank_feed_runs set started_at = started_at - interval '20 minutes', finished_at = finished_at - interval '20 minutes';
update public.zoho_bank_feed_state set last_error_at = last_error_at - interval '20 minutes';
insert into results select 'manual run is full', (public.zoho_bank_run_start(:rks, true))->>'kind' = 'full';
select public.zoho_bank_run_finish((select id from public.zoho_bank_feed_runs where finished_at is null), 2, null, '{}');
insert into results select 'success clears the error', (select fail_count = 0 and last_error is null from public.zoho_bank_feed_state);

-- pace: idle 10 minutes; page open (seen) 1 minute
truncate net.calls;
insert into results select 'idle: no call 0 minutes after a run', public.zoho_bank_feed_tick() = 0;
update public.zoho_bank_feed_runs set started_at = started_at - interval '2 minutes';
insert into results select 'idle: no call 2 minutes after', public.zoho_bank_feed_tick() = 0;
update public.zoho_bank_feed_state set last_viewed_at = now();
insert into results select 'page open: a call 2 minutes after', public.zoho_bank_feed_tick() = 1;
update public.zoho_bank_feed_state set last_viewed_at = now() - interval '6 minutes';
update public.zoho_bank_feed_runs set started_at = started_at - interval '9 minutes';
insert into results select 'idle: a call 11 minutes after', public.zoho_bank_feed_tick() = 1;
-- back-off after a failure
update public.zoho_bank_feed_state set fail_count = 3, last_error_at = now() - interval '5 minutes';
insert into results select 'back-off: 8 minutes after a third failure, no call', public.zoho_bank_feed_tick() = 0;
update public.zoho_bank_feed_state set fail_count = 0, last_error_at = null;
-- daily cap
-- the runs above were moved back by minutes: just after midnight in India they would belong to yesterday, and yesterday's calls do not count
update public.zoho_bank_feed_runs set started_at = greatest(started_at, date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
update public.zoho_bank_feed_config set value = '10' where key = 'daily_call_cap';
insert into results select 'cap reached: no call', public.zoho_bank_feed_tick() = 0;
update public.zoho_bank_feed_config set value = '1000' where key = 'daily_call_cap';

-- signed-in doors and RLS
set role authenticated;
select set_config('t.tenant', '1aca8f16-a17c-4a99-96a9-a67302d0a430', false), set_config('t.admin', 'no', false);
insert into results select 'non-Admin sees no accounts', (select count(*) from public.zoho_bank_accounts) = 0;
do $$ begin perform public.zoho_bank_feed_status(); insert into results values ('non-Admin refused status', false); exception when others then insert into results values ('non-Admin refused status', true); end $$;
do $$ begin perform public.zoho_bank_feed_manual_start(); insert into results values ('non-Admin refused sync', false); exception when others then insert into results values ('non-Admin refused sync', true); end $$;
do $$ begin perform * from public.zoho_token_cache; insert into results values ('token cache hidden', false); exception when others then insert into results values ('token cache hidden', true); end $$;
do $$ begin perform * from public.zoho_bank_feed_config; insert into results values ('config (key) hidden', false); exception when others then insert into results values ('config (key) hidden', true); end $$;
do $$ begin perform public.zoho_bank_ingest('1aca8f16-a17c-4a99-96a9-a67302d0a430', '[]', '[]'); insert into results values ('signed-in user cannot ingest', false); exception when others then insert into results values ('signed-in user cannot ingest', true); end $$;
select set_config('t.admin', 'yes', false);
insert into results select 'Admin sees accounts and lines', (select count(*) from public.zoho_bank_accounts) = 2 and (select count(*) from public.zoho_bank_txns) = 4;
insert into results select 'Admin status', (public.zoho_bank_feed_status())->>'enabled' = 'true';
select public.zoho_bank_feed_seen();
reset role;
insert into results select 'seen recorded', (select last_viewed_at > now() - interval '1 minute' from public.zoho_bank_feed_state);
set role authenticated;
select set_config('t.tenant', '346b813c-572d-487a-ba55-e800f04753fd', false);
insert into results select 'Kinetic Admin sees no RKS lines', (select count(*) from public.zoho_bank_txns) = 0;
do $$ begin perform public.zoho_bank_feed_manual_start(); insert into results values ('Kinetic sync refused', false); exception when others then insert into results values ('Kinetic sync refused', true); end $$;
reset role;

\i supabase/migrations/1890_undo.sql
insert into results select 'undo removes the tables', to_regclass('public.zoho_bank_txns') is null;
select case when ok then 'PASS' else 'FAIL' end, name from results;
select count(*) filter (where not ok) as failed from results \gset
\if :failed
  \echo FAILED
\else
  \echo 'bank-feed-db ok'
\endif
