-- 1890 · Live Zoho bank feed in Finance (19 Dec, Ameya: "add live banking feed which you will take from zoho every 1 minute or so so it
-- is updated, add it in finance").
--
-- What this adds (nothing runs until 1891 schedules it, and the edge function zoho-bank-feed is deployed):
--   1. zoho_bank_feed_config: on/off, the key the tick sends to zoho-bank-feed, its address, the companies it runs for (RKS only),
--      the pace (every minute while an Admin has Finance > Bank open, every 10 minutes otherwise) and a daily cap on Zoho calls. Server only.
--   2. zoho_token_cache: the Zoho access token, kept until it ends so the feed asks Zoho for a new one about once an hour (Zoho allows a
--      refresh token 10 new access tokens in 10 minutes). Server only; nobody signed in can read it.
--   3. zoho_bank_accounts and zoho_bank_txns: what Zoho shows, saved by Zoho's own ids (no duplicates). Read only for the company's Admins.
--      A line that is no longer in Zoho is marked removed_at, never deleted.
--   4. zoho_bank_feed_runs (one row per run, with the number of Zoho calls) and zoho_bank_feed_state (per company: last good run,
--      last error, when an Admin last had the page open).
--   5. Doors: zoho_bank_run_start / _finish / zoho_bank_ingest (service role only, for the edge function); zoho_bank_feed_tick (the
--      schedule); zoho_bank_feed_manual_start ("Sync now", Admin); zoho_bank_feed_seen and zoho_bank_feed_status (the page, Admin).
-- READ ONLY ON ZOHO: nothing here or in zoho-bank-feed writes to Zoho. zoho-invoice and Kinetic are not touched. Undo: 1890_undo.sql.

-- 1. config ------------------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_bank_feed_config (key text primary key, value text not null);
alter table public.zoho_bank_feed_config enable row level security;
revoke all on public.zoho_bank_feed_config from anon, authenticated;
grant select on public.zoho_bank_feed_config to service_role;
insert into public.zoho_bank_feed_config (key, value) values
  ('enabled', 'off'),
  ('cron_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')),
  ('function_url', 'https://llfakrxybqhrgeszicoa.supabase.co/functions/v1/zoho-bank-feed'),
  ('tenants', '1aca8f16-a17c-4a99-96a9-a67302d0a430'),   -- RKS GLOBAL LOGISTICS PRIVATE LIMITED
  ('busy_minutes', '1'),                                  -- while an Admin has the Bank page open (seen in the last 5 minutes)
  ('idle_minutes', '10'),                                 -- otherwise
  ('daily_call_cap', '1000')                              -- Zoho calls a day for the feed (IST day); Zoho Standard allows 2000 in all
on conflict (key) do nothing;

create or replace function public.zoho_bank_cfg(p_key text, p_default text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.zoho_bank_feed_config where key = p_key), p_default)
$$;
revoke all on function public.zoho_bank_cfg(text, text) from public, anon, authenticated;

create or replace function public.zoho_bank_feed_tenant_on(p_tenant uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_tenant is not null and p_tenant::text = any (string_to_array(replace(public.zoho_bank_cfg('tenants', ''), ' ', ''), ','))
$$;
revoke all on function public.zoho_bank_feed_tenant_on(uuid) from public, anon, authenticated;

-- 2. token cache -------------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_token_cache (
  co text primary key,
  access_token text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);
alter table public.zoho_token_cache enable row level security;
revoke all on public.zoho_token_cache from anon, authenticated;
grant select, insert, update, delete on public.zoho_token_cache to service_role;

-- 3. accounts and lines ------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_bank_accounts (
  tenant_id uuid not null references public.tenants(id),
  account_id text not null,
  name text not null default '',
  account_type text not null default 'bank',
  currency text not null default 'INR',
  balance numeric not null default 0,
  bank_balance numeric,
  uncategorized integer,
  is_active boolean not null default true,
  fingerprint text,
  synced_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  primary key (tenant_id, account_id)
);
alter table public.zoho_bank_accounts enable row level security;
revoke all on public.zoho_bank_accounts from anon, authenticated;
grant select on public.zoho_bank_accounts to authenticated;
grant select, insert, update, delete on public.zoho_bank_accounts to service_role;
drop policy if exists "zoho bank accounts admin read" on public.zoho_bank_accounts;
create policy "zoho bank accounts admin read" on public.zoho_bank_accounts for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));

create table if not exists public.zoho_bank_txns (
  tenant_id uuid not null references public.tenants(id),
  txn_id text not null,
  account_id text not null,
  date date not null,
  amount numeric not null,
  direction text not null check (direction in ('in', 'out')),
  status text not null default '',
  description text not null default '',
  payee text not null default '',
  reference text not null default '',
  currency text not null default 'INR',
  first_seen_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (tenant_id, txn_id)
);
create index if not exists zoho_bank_txns_date on public.zoho_bank_txns (tenant_id, date desc);
create index if not exists zoho_bank_txns_account on public.zoho_bank_txns (tenant_id, account_id, date desc);
alter table public.zoho_bank_txns enable row level security;
revoke all on public.zoho_bank_txns from anon, authenticated;
grant select on public.zoho_bank_txns to authenticated;
grant select, insert, update, delete on public.zoho_bank_txns to service_role;
drop policy if exists "zoho bank txns admin read" on public.zoho_bank_txns;
create policy "zoho bank txns admin read" on public.zoho_bank_txns for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));

-- 4. runs and state ----------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_bank_feed_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  kind text not null check (kind in ('quick', 'full', 'deep')),
  manual boolean not null default false,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  api_calls integer not null default 0,
  summary jsonb,
  error text
);
create index if not exists zoho_bank_feed_runs_tenant on public.zoho_bank_feed_runs (tenant_id, started_at desc);
alter table public.zoho_bank_feed_runs enable row level security;
revoke all on public.zoho_bank_feed_runs from anon, authenticated;
grant select, insert, update, delete on public.zoho_bank_feed_runs to service_role;

create table if not exists public.zoho_bank_feed_state (
  tenant_id uuid primary key references public.tenants(id),
  last_viewed_at timestamptz,
  last_ok_at timestamptz,
  last_full_at timestamptz,
  last_deep_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  fail_count integer not null default 0
);
alter table public.zoho_bank_feed_state enable row level security;
revoke all on public.zoho_bank_feed_state from anon, authenticated;
grant select, insert, update, delete on public.zoho_bank_feed_state to service_role;

-- 5. doors -------------------------------------------------------------------------------------------------------------------------
-- Zoho calls the feed made today (IST day).
create or replace function public.zoho_bank_calls_today(p_tenant uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(api_calls), 0)::int from public.zoho_bank_feed_runs
   where tenant_id = p_tenant and started_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
$$;
revoke all on function public.zoho_bank_calls_today(uuid) from public, anon, authenticated;

-- Starts a run, or returns null when one is running (started in the last 3 minutes and not finished) or, for "Sync now", when a run
-- started in the last 30 seconds. Kind: deep on the first run and once a day, full once an hour (and on "Sync now"), quick otherwise.
create or replace function public.zoho_bank_run_start(p_tenant uuid, p_manual boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.zoho_bank_feed_state; v_kind text; v_id uuid;
begin
  if not public.zoho_bank_feed_tenant_on(p_tenant) then return null; end if;
  perform pg_advisory_xact_lock(hashtext('zoho_bank_run:' || p_tenant::text));
  if exists (select 1 from public.zoho_bank_feed_runs where tenant_id = p_tenant and finished_at is null and started_at > now() - interval '3 minutes') then return null; end if;
  if p_manual and exists (select 1 from public.zoho_bank_feed_runs where tenant_id = p_tenant and started_at > now() - interval '30 seconds') then return null; end if;
  insert into public.zoho_bank_feed_state (tenant_id) values (p_tenant) on conflict (tenant_id) do nothing;
  select * into s from public.zoho_bank_feed_state where tenant_id = p_tenant;
  v_kind := case when s.last_deep_at is null or s.last_deep_at < now() - interval '24 hours' then 'deep'
                 when p_manual or s.last_full_at is null or s.last_full_at < now() - interval '60 minutes' then 'full'
                 else 'quick' end;
  insert into public.zoho_bank_feed_runs (tenant_id, kind, manual) values (p_tenant, v_kind, p_manual) returning id into v_id;
  return jsonb_build_object('run_id', v_id, 'kind', v_kind, 'tenant_id', p_tenant);
end $$;
revoke all on function public.zoho_bank_run_start(uuid, boolean) from public, anon, authenticated;
grant execute on function public.zoho_bank_run_start(uuid, boolean) to service_role;

create or replace function public.zoho_bank_run_finish(p_run uuid, p_calls integer, p_error text, p_summary jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare r public.zoho_bank_feed_runs;
begin
  update public.zoho_bank_feed_runs set finished_at = now(), api_calls = greatest(coalesce(p_calls, 0), 0), error = left(p_error, 500), summary = p_summary
   where id = p_run and finished_at is null returning * into r;
  if r.id is null then return; end if;
  if p_error is null then
    update public.zoho_bank_feed_state set last_ok_at = now(), fail_count = 0, last_error = null, last_error_at = null,
           last_full_at = case when r.kind in ('full', 'deep') then now() else last_full_at end,
           last_deep_at = case when r.kind = 'deep' then now() else last_deep_at end
     where tenant_id = r.tenant_id;
  else
    update public.zoho_bank_feed_state set fail_count = fail_count + 1, last_error = left(p_error, 500), last_error_at = now() where tenant_id = r.tenant_id;
  end if;
  -- runs older than 14 days are not needed (the daily count only reads today's)
  delete from public.zoho_bank_feed_runs where tenant_id = r.tenant_id and started_at < now() - interval '14 days';
end $$;
revoke all on function public.zoho_bank_run_finish(uuid, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.zoho_bank_run_finish(uuid, integer, text, jsonb) to service_role;

-- Saves one run's read. p_accounts: every bank account Zoho listed (fingerprint null = keep the saved one, the account was not read).
-- p_reads: per account read, its lines and whether the read was complete for the whole history (all) or from window_from on; inside
-- that period a saved line Zoho no longer has is marked removed. Only rows that really changed are written.
create or replace function public.zoho_bank_ingest(p_tenant uuid, p_accounts jsonb, p_reads jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r jsonb; v_new int := 0; v_changed int := 0; v_removed int := 0; v_n int; v_c int; v_ids text[];
begin
  if not public.zoho_bank_feed_tenant_on(p_tenant) then raise exception 'The bank feed is not on for this company.'; end if;

  insert into public.zoho_bank_accounts as t (tenant_id, account_id, name, account_type, currency, balance, bank_balance, uncategorized, is_active, fingerprint)
  select p_tenant, x.account_id, coalesce(x.name, ''), coalesce(x.account_type, 'bank'), coalesce(x.currency, 'INR'), coalesce(x.balance, 0), x.bank_balance,
         x.uncategorized, coalesce(x.is_active, true), x.fingerprint
    from jsonb_to_recordset(coalesce(p_accounts, '[]'::jsonb)) as x(account_id text, name text, account_type text, currency text, balance numeric,
         bank_balance numeric, uncategorized int, is_active boolean, fingerprint text)
   where x.account_id is not null and x.account_id <> ''
  on conflict (tenant_id, account_id) do update set
    name = excluded.name, account_type = excluded.account_type, currency = excluded.currency, balance = excluded.balance,
    bank_balance = excluded.bank_balance, uncategorized = excluded.uncategorized, is_active = excluded.is_active,
    fingerprint = coalesce(excluded.fingerprint, t.fingerprint), synced_at = now(),
    changed_at = case when (t.name, t.balance, t.bank_balance, t.uncategorized, t.is_active)
                      is distinct from (excluded.name, excluded.balance, excluded.bank_balance, excluded.uncategorized, excluded.is_active) then now() else t.changed_at end;
  -- an account Zoho no longer lists is shown as inactive
  if jsonb_array_length(coalesce(p_accounts, '[]'::jsonb)) > 0 then
    update public.zoho_bank_accounts set is_active = false, changed_at = now()
     where tenant_id = p_tenant and is_active
       and account_id not in (select x->>'account_id' from jsonb_array_elements(p_accounts) x);
  end if;

  for r in select * from jsonb_array_elements(coalesce(p_reads, '[]'::jsonb)) loop
    with rows as (
      select distinct on (x.txn_id) x.* from jsonb_to_recordset(coalesce(r->'txns', '[]'::jsonb)) as x(txn_id text, date date, amount numeric, direction text,
             status text, description text, payee text, reference text, currency text)
       where x.txn_id is not null and x.txn_id <> '' and x.date is not null and x.direction in ('in', 'out')
    ), up as (
      insert into public.zoho_bank_txns as t (tenant_id, txn_id, account_id, date, amount, direction, status, description, payee, reference, currency)
      select p_tenant, x.txn_id, r->>'account_id', x.date, abs(coalesce(x.amount, 0)), x.direction, coalesce(x.status, ''), coalesce(x.description, ''),
             coalesce(x.payee, ''), coalesce(x.reference, ''), coalesce(x.currency, 'INR') from rows x
      on conflict (tenant_id, txn_id) do update set
        account_id = excluded.account_id, date = excluded.date, amount = excluded.amount, direction = excluded.direction, status = excluded.status,
        description = excluded.description, payee = excluded.payee, reference = excluded.reference, currency = excluded.currency,
        changed_at = now(), removed_at = null
      where (t.account_id, t.date, t.amount, t.direction, t.status, t.description, t.payee, t.reference, t.currency, t.removed_at)
            is distinct from (excluded.account_id, excluded.date, excluded.amount, excluded.direction, excluded.status, excluded.description,
                              excluded.payee, excluded.reference, excluded.currency, null::timestamptz)
      returning (xmax = 0) as inserted
    )
    select count(*) filter (where inserted), count(*) filter (where not inserted) into v_n, v_c from up;
    v_new := v_new + coalesce(v_n, 0);
    v_changed := v_changed + coalesce(v_c, 0);

    if coalesce((r->>'all')::boolean, false) or (r->>'window_from') is not null then
      select coalesce(array_agg(x->>'txn_id'), '{}') into v_ids from jsonb_array_elements(coalesce(r->'txns', '[]'::jsonb)) x;
      update public.zoho_bank_txns set removed_at = now(), changed_at = now()
       where tenant_id = p_tenant and account_id = r->>'account_id' and removed_at is null
         and (coalesce((r->>'all')::boolean, false) or date >= (r->>'window_from')::date)
         and not (txn_id = any (v_ids));
      get diagnostics v_n = row_count;
      v_removed := v_removed + v_n;
    end if;
  end loop;
  return jsonb_build_object('lines_new', v_new, 'lines_changed', v_changed, 'lines_removed', v_removed);
end $$;
revoke all on function public.zoho_bank_ingest(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.zoho_bank_ingest(uuid, jsonb, jsonb) to service_role;

-- "Sync now" on the page: an Admin of a company the feed runs for. Null when a run is going or one started under 30 seconds ago.
create or replace function public.zoho_bank_feed_manual_start() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() then raise exception 'Only an Admin can sync the bank feed.'; end if;
  if not public.zoho_bank_feed_tenant_on(v_t) then raise exception 'The bank feed is not set up for this company.'; end if;
  if not exists (select 1 from public.zoho_connections where tenant_id = v_t and connected) then raise exception 'Zoho is not connected for this company.'; end if;
  if public.zoho_bank_calls_today(v_t) >= public.zoho_bank_cfg('daily_call_cap', '1000')::int then
    raise exception 'Today''s Zoho call allowance for the bank feed is used up. It starts again at midnight.';
  end if;
  return public.zoho_bank_run_start(v_t, true);
end $$;
revoke all on function public.zoho_bank_feed_manual_start() from public, anon;
grant execute on function public.zoho_bank_feed_manual_start() to authenticated;

-- The page says an Admin is looking (every minute while it is open): the tick then runs every busy_minutes.
create or replace function public.zoho_bank_feed_seen() returns void
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() or not public.zoho_bank_feed_tenant_on(v_t) then return; end if;
  insert into public.zoho_bank_feed_state (tenant_id, last_viewed_at) values (v_t, now())
  on conflict (tenant_id) do update set last_viewed_at = now()
   where zoho_bank_feed_state.last_viewed_at is null or zoho_bank_feed_state.last_viewed_at < now() - interval '30 seconds';
end $$;
revoke all on function public.zoho_bank_feed_seen() from public, anon;
grant execute on function public.zoho_bank_feed_seen() to authenticated;

-- What the page shows under the heading: is the feed on, the pace, the last good sync, the last error, calls used today.
create or replace function public.zoho_bank_feed_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); s public.zoho_bank_feed_state; v_last timestamptz; v_running boolean;
begin
  if not public.is_admin() then raise exception 'Only an Admin can see the bank feed.'; end if;
  select * into s from public.zoho_bank_feed_state where tenant_id = v_t;
  select max(started_at) into v_last from public.zoho_bank_feed_runs where tenant_id = v_t;
  select exists (select 1 from public.zoho_bank_feed_runs where tenant_id = v_t and finished_at is null and started_at > now() - interval '3 minutes') into v_running;
  return jsonb_build_object(
    'set_up', public.zoho_bank_feed_tenant_on(v_t),
    'enabled', public.zoho_bank_cfg('enabled', 'off') = 'on',
    'connected', exists (select 1 from public.zoho_connections where tenant_id = v_t and connected),
    'busy_minutes', public.zoho_bank_cfg('busy_minutes', '1')::int,
    'idle_minutes', public.zoho_bank_cfg('idle_minutes', '10')::int,
    'daily_call_cap', public.zoho_bank_cfg('daily_call_cap', '1000')::int,
    'calls_today', public.zoho_bank_calls_today(v_t),
    'last_ok_at', s.last_ok_at, 'last_run_at', v_last, 'running', v_running,
    'last_error', s.last_error, 'last_error_at', s.last_error_at, 'fail_count', coalesce(s.fail_count, 0));
end $$;
revoke all on function public.zoho_bank_feed_status() from public, anon;
grant execute on function public.zoho_bank_feed_status() to authenticated;

-- The schedule (1891, every minute). Calls zoho-bank-feed for each company that is due: not running, under today's cap, past its
-- back-off after a failure (2, 4, 8 … up to 30 minutes), and busy_minutes (page open) or idle_minutes since its last run.
-- Returns how many calls it sent.
create or replace function public.zoho_bank_feed_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare v_t uuid; s public.zoho_bank_feed_state; v_last timestamptz; v_gap int; v_sent int := 0; v_url text; v_key text;
begin
  if public.zoho_bank_cfg('enabled', 'off') <> 'on' or to_regnamespace('net') is null then return 0; end if;
  v_url := public.zoho_bank_cfg('function_url', ''); v_key := public.zoho_bank_cfg('cron_key', '');
  if v_url = '' or v_key = '' then return 0; end if;
  for v_t in select c.tenant_id from public.zoho_connections c where c.connected and public.zoho_bank_feed_tenant_on(c.tenant_id) loop
    if exists (select 1 from public.zoho_bank_feed_runs where tenant_id = v_t and finished_at is null and started_at > now() - interval '3 minutes') then continue; end if;
    if public.zoho_bank_calls_today(v_t) >= public.zoho_bank_cfg('daily_call_cap', '1000')::int then continue; end if;
    select * into s from public.zoho_bank_feed_state where tenant_id = v_t;
    if coalesce(s.fail_count, 0) > 0 and s.last_error_at > now() - least(30, power(2, least(s.fail_count, 6))::int) * interval '1 minute' then continue; end if;
    v_gap := case when s.last_viewed_at > now() - interval '5 minutes' then public.zoho_bank_cfg('busy_minutes', '1')::int
                  else public.zoho_bank_cfg('idle_minutes', '10')::int end;
    select max(started_at) into v_last from public.zoho_bank_feed_runs where tenant_id = v_t;
    if v_last is not null and v_last > now() - make_interval(mins => greatest(v_gap, 1)) + interval '15 seconds' then continue; end if;
    perform net.http_post(url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-feed-key', v_key),
                          body := jsonb_build_object('tenant_id', v_t), timeout_milliseconds := 5000);
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end $$;
revoke all on function public.zoho_bank_feed_tick() from public, anon, authenticated;
