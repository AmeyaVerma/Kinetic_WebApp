-- Rolled-back proof for 0898. Run from supabase/migrations with psql as the owner. Nothing is kept.
begin;
select 'current_date uses before' as check, (select count(*) from regexp_matches(pg_get_functiondef('public.rks_alerts()'::regprocedure), '\mcurrent_date\M', 'gi')) as n;
\i 0898_alerts_india_date.sql
select 'no current_date left in rks_alerts' as check, pg_get_functiondef('public.rks_alerts()'::regprocedure) !~* '\mcurrent_date\M' as ok;
select 'India date used' as check, position('Asia/Kolkata' in pg_get_functiondef('public.rks_alerts()'::regprocedure)) > 0 as ok;
-- the function still compiles and runs (returns the caller's alerts, possibly none)
select 'rks_alerts still runs' as check, (select count(*) >= 0 from public.rks_alerts()) as ok;
-- running it twice changes nothing
\i 0898_alerts_india_date.sql
rollback;
