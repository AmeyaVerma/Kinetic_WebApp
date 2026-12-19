-- 1891 proof. 1: the schedule and switch. 2: the last runs (kind, Zoho calls, error). 3: calls today against the cap. 4: what is saved.
select jobname, schedule, active, command from cron.job where jobname = 'zoho-bank-feed';
select key, value from public.zoho_bank_feed_config where key in ('enabled', 'tenants', 'busy_minutes', 'idle_minutes', 'daily_call_cap');
select started_at, finished_at, kind, manual, api_calls, summary, error from public.zoho_bank_feed_runs order by started_at desc limit 15;
select tenant_id, public.zoho_bank_calls_today(tenant_id) calls_today, last_ok_at, last_full_at, last_deep_at, fail_count, last_error from public.zoho_bank_feed_state;
select tenant_id, count(*) accounts, max(synced_at) synced from public.zoho_bank_accounts group by 1;
select tenant_id, count(*) lines, count(*) filter (where removed_at is not null) removed, min(date), max(date) from public.zoho_bank_txns group by 1;
