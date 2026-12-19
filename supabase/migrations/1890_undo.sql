-- Undo 1890 (run 1891_undo.sql first if the feed was switched on). Removes the feed's tables and doors; Zoho and zoho-invoice are untouched.
select cron.unschedule(jobid) from cron.job where jobname = 'zoho-bank-feed';
drop function if exists public.zoho_bank_feed_tick();
drop function if exists public.zoho_bank_feed_status();
drop function if exists public.zoho_bank_feed_seen();
drop function if exists public.zoho_bank_feed_manual_start();
drop function if exists public.zoho_bank_ingest(uuid, jsonb, jsonb);
drop function if exists public.zoho_bank_run_finish(uuid, integer, text, jsonb);
drop function if exists public.zoho_bank_run_start(uuid, boolean);
drop function if exists public.zoho_bank_calls_today(uuid);
drop function if exists public.zoho_bank_feed_tenant_on(uuid);
drop function if exists public.zoho_bank_cfg(text, text);
drop table if exists public.zoho_bank_feed_state;
drop table if exists public.zoho_bank_feed_runs;
drop table if exists public.zoho_bank_txns;
drop table if exists public.zoho_bank_accounts;
drop table if exists public.zoho_token_cache;
drop table if exists public.zoho_bank_feed_config;
