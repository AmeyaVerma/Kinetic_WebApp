-- 4009 (kr/026): one place that says how the timed jobs and server functions are doing.
--   job_log      one row for each run of a server function (which, company, start, length, ok or the error). Kept 90 days. The timed jobs already have their own log in the database.
--   job_health   one row for each job or function: last run, last good run, failing or standing still since when. Worked out every 5 minutes.
--   erp_alive()  now also answers "ok": false and names what fails. While all is well it says ok and the time, as before.
-- Mails go only to the addresses in the server's own settings (function health-mail); no address is kept here.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $once$ begin if exists (select 1 from public._functions_before where migration = 4009) then raise exception '4009 has already been run. Nothing was changed.'; end if; end $once$;

create table public.job_log (
  id bigint generated always as identity primary key, name text not null check (length(name) between 2 and 60), action text check (length(action) <= 60), tenant_id uuid,
  started_at timestamptz not null, ms int not null check (ms >= 0), ok boolean not null, error text check (length(error) <= 400));
create index job_log_name on public.job_log (name, started_at desc);
create index job_log_when on public.job_log (started_at desc);
create table public.job_health (
  name text primary key, kind text not null check (kind in ('job', 'function')), schedule text, last_run timestamptz, last_ok timestamptz, last_error text, fails int not null default 0,
  state text not null default 'ok' check (state in ('ok', 'failing', 'stale', 'off')), since timestamptz, first_seen timestamptz not null default now(), checked_at timestamptz not null default now(),
  mailed_state text, mailed_at timestamptz);
create table public.job_health_mail (one boolean primary key default true check (one), tried_at timestamptz, sent_at timestamptz, note text);
insert into public.job_health_mail default values;
alter table public.job_log enable row level security;
alter table public.job_health enable row level security;
alter table public.job_health_mail enable row level security;
revoke all on public.job_log, public.job_health, public.job_health_mail from public, anon, authenticated;
grant all on public.job_log, public.job_health, public.job_health_mail to service_role;

create function public._job_label(p text) returns text language sql immutable set search_path to 'public' as $$ select coalesce(('{"cutoff-reminders": "Cut-off reminders", "ops-alerts": "Operations alerts", "zoho-status": "Payments read from Zoho", "rks-work-tick": "Tasks and reminders", "expire-quotations": "Quotations that run out", "push-run": "Phone alerts", "zoho-nightly-check": "Nightly money check with Zoho", "free-day-warnings": "Free day warnings", "purge-read-notifications": "Old read alerts removed", "portal-free-days": "Free day alerts in the portal", "bl-auto-check": "BL check", "zoho-bank-feed": "Bank lines from Zoho", "zoho-books-sync": "Invoices and bills from Zoho", "end-old-sign-ins": "Old sign-ins ended", "bl-learn-daily": "BL reader learns", "zoho-items": "Item list from Zoho", "rks-booking-upkeep": "Bookings closed on time", "rks-cutoff-reminders": "Cut-off reminders (RKS)", "rks-weekly-check": "Weekly check", "rks-morning-summary": "Morning summary", "kl-mto-remind": "MTO certificate reminders", "kl-booking-upkeep": "Bookings closed on time", "kl-box-warnings": "Container warnings", "kl-cutoff-reminders": "Cut-off reminders (Kinetic)", "office-renewals": "Office renewal reminders", "zoho-queue": "Waiting Zoho invoices sent", "data-requests-due": "Data request reminders", "system-health": "This health check", "zoho-invoice (server)": "Zoho invoices and bills", "zoho-bank-feed (server)": "Bank lines from Zoho, reading", "zoho-books-sync (server)": "Invoices and bills from Zoho, reading", "zoho-items (server)": "Item list from Zoho, reading", "push-send (server)": "Phone alerts, sending", "report-mail (server)": "Problem report mails", "mail-check (server)": "Mail inbox", "bl-reader (server)": "BL reader", "calls (server)": "Calls to the server functions"}'::jsonb) ->> p, p) $$;
-- the longest time that should pass between two runs of a schedule
create function public._job_gap(p text) returns interval language plpgsql immutable set search_path to 'public' as $$
declare f text[]; n int;
begin
  if p ~ '^\d+ seconds?$' then return split_part(p, ' ', 1)::int * interval '1 second'; end if;
  f := regexp_split_to_array(btrim(p), '\s+');
  if array_length(f, 1) <> 5 then return interval '1 day'; end if;
  if f[5] <> '*' then return case f[5] when '1-6' then interval '2 days' when '1-5' then interval '3 days' else interval '7 days' end; end if;
  if f[3] <> '*' then return interval '31 days'; end if;
  if f[2] ~ '^\*/\d+$' then return split_part(f[2], '/', 2)::int * interval '1 hour'; end if;
  if f[2] <> '*' then return interval '1 day'; end if;
  if f[1] = '*' then return interval '1 minute'; end if;
  if f[1] ~ '/\d+$' then n := split_part(f[1], '/', 2)::int; return n * interval '1 minute'; end if;
  return interval '1 hour';
end $$;

-- p_all: read the whole history (once, when this file is run); otherwise the last 4,000 runs, by their number, so a long history costs nothing
create function public.system_health_check(p_all boolean default false) returns int language plpgsql security definer set search_path to 'public' as $$
declare v_bad int := 0; v_out int; v_of int; v_url text; v_key text;
begin
  -- 1. the timed jobs
  with w as (select d.jobid, d.status, d.start_time, d.return_message from cron.job_run_details d order by d.runid desc limit case when p_all then null else 4000 end),
  a as (select jobid, max(start_time) last_run, max(start_time) filter (where status = 'succeeded') last_ok from w where status in ('succeeded', 'failed') group by jobid),
  j as (select c.jobname::text as name, c.schedule::text as schedule, c.active, a.last_run, coalesce(a.last_ok, h.last_ok) last_ok, a.jobid is not null seen, h.fails old_fails, h.last_error old_error,
      (select count(*) from w where w.jobid = c.jobid and w.status = 'failed' and w.start_time > coalesce(a.last_ok, h.last_ok, '-infinity')) fails,
      (select left(split_part(w.return_message, E'\n', 1), 400) from w where w.jobid = c.jobid and w.status = 'failed' order by w.start_time desc limit 1) err
    from cron.job c left join a on a.jobid = c.jobid left join public.job_health h on h.name = c.jobname where c.jobname is not null)
  insert into public.job_health as t (name, kind, schedule, last_run, last_ok, last_error, fails, state)
  select name, 'job', schedule, last_run, last_ok, err, case when seen then fails else coalesce(old_fails, 0) end, case when active then 'ok' else 'off' end from j
  on conflict (name) do update set schedule = excluded.schedule, last_run = coalesce(excluded.last_run, t.last_run), last_ok = coalesce(excluded.last_ok, t.last_ok), last_error = coalesce(excluded.last_error, t.last_error),
    fails = excluded.fails, checked_at = now(), state = case when excluded.state = 'off' then 'off' when t.state = 'off' then 'ok' else t.state end;
  delete from public.job_health h where h.kind = 'job' and not exists (select 1 from cron.job c where c.jobname = h.name);

  -- 2. the server functions: their own log, and the BL reader's older one
  with l as (select name, started_at, ok, error from public.job_log where started_at > now() - interval '7 days'
      union all select 'bl-reader', started_at, error is null and finished_at is not null, coalesce(error, 'It did not finish.') from public.bl_auto_runs
        where started_at > now() - interval '7 days' and (finished_at is not null or started_at < now() - interval '10 minutes')),
  a as (select name, max(started_at) last_run, max(started_at) filter (where ok) last_ok from l group by name)
  insert into public.job_health as t (name, kind, last_run, last_ok, last_error, fails)
  select a.name || ' (server)', 'function', a.last_run, a.last_ok, (select left(l.error, 400) from l where l.name = a.name and not l.ok order by l.started_at desc limit 1),
    (select count(*) from l where l.name = a.name and not l.ok and l.started_at > coalesce(a.last_ok, '-infinity')) from a
  on conflict (name) do update set last_run = excluded.last_run, last_ok = coalesce(excluded.last_ok, t.last_ok), last_error = coalesce(excluded.last_error, t.last_error), fails = excluded.fails, checked_at = now();
  -- calls that got no answer at all: a function that does not start cannot write its own row
  begin
    execute $q$select count(*) filter (where timed_out or status_code >= 500 or status_code is null), count(*) from net._http_response where created > now() - interval '1 hour'$q$ into v_out, v_of;
    insert into public.job_health as t (name, kind, last_run, last_ok, last_error, fails) values ('calls (server)', 'function', now(), case when v_out < 5 or v_out * 2 < v_of then now() end,
      case when v_out > 0 then v_out || ' of ' || v_of || ' calls in the last hour got no good answer.' end, case when v_out >= 5 and v_out * 2 >= v_of then 3 else 0 end)
    on conflict (name) do update set last_run = excluded.last_run, last_ok = coalesce(excluded.last_ok, t.last_ok), last_error = coalesce(excluded.last_error, t.last_error), fails = excluded.fails, checked_at = now();
  exception when others then null; end;

  -- 3. failing: a job of once an hour or less by its last run, anything else by three in a row. Standing still: no good run in the time its schedule allows.
  update public.job_health h set state = n.state, since = case when n.state = 'ok' then null when h.state = n.state then h.since else now() end
  from (select name, case when fails >= case when kind = 'job' and public._job_gap(schedule) >= interval '1 hour' then 1 else 3 end then 'failing'
      when kind = 'job' and greatest(last_ok, first_seen) < now() - case when public._job_gap(schedule) >= interval '1 day' then public._job_gap(schedule) + interval '2 hours' else public._job_gap(schedule) * 2 + interval '10 minutes' end then 'stale'
      else 'ok' end state from public.job_health where state <> 'off') n
  where n.name = h.name and n.state <> h.state;
  delete from public.job_log where started_at < now() - interval '90 days';
  select count(*) into v_bad from public.job_health where state in ('failing', 'stale');

  -- 4. something to tell: the mail function is called, at most once an hour while it cannot send
  if to_regnamespace('net') is not null and exists (select 1 from public._health_to_mail()) and not exists (select 1 from public.job_health_mail where note is not null and tried_at > now() - interval '1 hour') then
    select value into v_url from public.push_config where key = 'function_url'; select value into v_key from public.push_config where key = 'cron_key';
    if v_url ~ '/push-send$' and v_key <> '' then
      update public.job_health_mail set tried_at = now(), note = coalesce(note, 'The mail function did not answer.');
      perform net.http_post(url := regexp_replace(v_url, 'push-send$', 'health-mail'), headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-key', v_key), body := '{}'::jsonb, timeout_milliseconds := 30000);
    end if;
  end if;
  return v_bad;
end $$;

-- what has not been told yet: new trouble (the same one at most every 6 hours), and what works again
create function public._health_to_mail() returns table (name text, label text, state text, since timestamptz, last_ok timestamptz, last_error text) language sql stable security definer set search_path to 'public' as $$
  select h.name, public._job_label(h.name), h.state, h.since, h.last_ok, h.last_error from public.job_health h
  where (h.state in ('failing', 'stale') and h.mailed_state is null and (h.mailed_at is null or h.mailed_at < now() - interval '6 hours')) or (h.state in ('ok', 'off') and h.mailed_state is not null)
  order by h.state <> 'failing', h.name $$;
-- the mail function says how it went. p_note null: sent.
create function public.system_health_mailed(p_names text[], p_note text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if p_note is null then
    update public.job_health set mailed_state = case when state in ('failing', 'stale') then state end, mailed_at = now() where name = any (p_names);
    update public.job_health_mail set sent_at = now(), tried_at = now(), note = null;
  else update public.job_health_mail set tried_at = now(), note = left(p_note, 300); end if;
end $$;

-- the page: an Admin sees the shared jobs and the ones of the own company
create function public.system_health() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_code text; v_not text;
begin
  if v_t is null or not public.is_admin() or public.portal_kind() is not null then raise exception 'Only an Admin can see this.' using errcode = 'insufficient_privilege'; end if;
  select portal_code into v_code from public.tenants where id = v_t;
  v_not := case v_code when 'rks' then '^(kl|cfs)-' when 'kinetic' then '^(rks|cfs)-' else '^(rks|kl)-' end;
  return jsonb_build_object(
    'checked_at', (select max(checked_at) from public.job_health),
    'mail', (select jsonb_build_object('sent_at', sent_at, 'note', note) from public.job_health_mail),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'label', public._job_label(name), 'kind', kind, 'schedule', schedule, 'last_run', last_run, 'last_ok', last_ok, 'error', case when state in ('failing', 'stale') then case when kind = 'job' or name in ('bl-reader (server)', 'calls (server)') then last_error
        else (select l.error from public.job_log l where l.name || ' (server)' = job_health.name and not l.ok and (l.tenant_id is null or l.tenant_id = v_t) order by l.started_at desc limit 1) end end, 'state', state, 'since', since)
        order by array_position(array['failing', 'stale', 'ok', 'off'], state), kind desc, name), '[]') from public.job_health where name !~ v_not),
    'failures', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]') from (select y.*, public._job_label(y.name) as label from (
        select c.jobname::text as name, d.start_time as at, (extract(epoch from d.end_time - d.start_time) * 1000)::int as ms, left(split_part(d.return_message, E'\n', 1), 400) as error
          from (select r.jobid, r.status, r.start_time, r.end_time, r.return_message from cron.job_run_details r order by r.runid desc limit 10000) d join cron.job c on c.jobid = d.jobid
          where d.status = 'failed' and d.start_time > now() - interval '24 hours'
        union all select l.name || ' (server)', l.started_at, l.ms, l.error from public.job_log l where not l.ok and l.started_at > now() - interval '24 hours' and (l.tenant_id is null or l.tenant_id = v_t)
        union all select 'bl-reader (server)', b.started_at, (extract(epoch from b.finished_at - b.started_at) * 1000)::int, coalesce(b.error, 'It did not finish.') from public.bl_auto_runs b
          where b.started_at > now() - interval '24 hours' and (b.error is not null or (b.finished_at is null and b.started_at < now() - interval '10 minutes'))) y
      where y.name !~ v_not order by y.at desc limit 100) x));
end $$;

create or replace function public.erp_alive() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ok boolean := false; v_bad text[];
begin
  begin -- the last hundred runs are read by their number, so a long job history costs nothing
    select exists (select 1 from (select d.status, d.start_time from cron.job_run_details d order by d.runid desc limit 100) x where x.status = 'succeeded' and x.start_time > now() - interval '30 minutes')
       and exists (select 1 from public.tenants limit 1) into v_ok;
    if not v_ok then v_bad := array['timed jobs']; end if;
    -- 4009: also what fails or stands still, by name only
    select v_bad || coalesce(array_agg(name order by name), '{}') into v_bad from public.job_health where state in ('failing', 'stale');
    if exists (select 1 from public.job_health) and not exists (select 1 from public.job_health where checked_at > now() - interval '30 minutes') then v_bad := v_bad || 'system-health'::text; end if;
    v_ok := v_ok and coalesce(cardinality(v_bad), 0) = 0;
  exception when others then v_ok := false; v_bad := array['database']; end;
  return jsonb_build_object('ok', v_ok, 'time', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI')) || case when v_ok then '{}'::jsonb else jsonb_build_object('failing', to_jsonb(v_bad)) end;
end $function$;

revoke all on function public._job_label(text), public._job_gap(text), public.system_health_check(boolean), public._health_to_mail(), public.system_health_mailed(text[], text), public.system_health() from public, anon, authenticated;
grant execute on function public.system_health() to authenticated;
grant execute on function public._health_to_mail(), public.system_health_mailed(text[], text) to service_role;
do $do$ begin
  if to_regclass('cron.job_run_details') is not null and exists (select 1 from information_schema.columns where table_schema = 'cron' and table_name = 'job' and column_name = 'active') then
    perform public.system_health_check(true);
    -- on the first day nothing old is mailed as news
    update public.job_health set mailed_state = state, mailed_at = now() where state in ('failing', 'stale');
    if to_regprocedure('cron.schedule(text,text,text)') is not null then perform cron.schedule('system-health', '3-59/5 * * * *', 'select public.system_health_check()'); end if;
  end if;
end $do$;
insert into public._functions_before (migration, signature, body) values (4009, '(done)', 'select 1');
notify pgrst, 'reload schema';
