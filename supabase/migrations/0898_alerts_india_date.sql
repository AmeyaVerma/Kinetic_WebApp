-- 0898 (M8 #181, Siddharth 12 Dec): lifecycle dates in India time on the server too.
-- The database clock runs in UTC, so rks_alerts() (the bell) used current_date, which is still "yesterday" in India until
-- 05:30 IST. Between midnight and 05:30 a step planned for today read as "Coming up" instead of "Did it get completed?",
-- an ETA that passed yesterday did not warn, and the daily keys (…-<date>) rolled over 5.5 hours late.
-- This rewrites every current_date in the live rks_alerts() as the India date, in place, so every earlier change to the
-- function (0522, 0626, 0681, 0711 …) stays. Runs once (a second run finds no current_date and stops). No table change.
-- Apply after 0897 (any order is safe; it touches only rks_alerts).
do $$
declare d text; n text;
begin
  if to_regprocedure('public.rks_alerts()') is null then raise notice '0898: rks_alerts() not found, skipped'; return; end if;
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if d !~* '\mcurrent_date\M' then raise notice '0898: rks_alerts already uses the India date'; return; end if;
  n := regexp_replace(d, '\mcurrent_date\M', '((now() at time zone ''Asia/Kolkata'')::date)', 'gi');
  execute n;
end $$;
