-- 0947: the bell said "MSDS missing on RKSF2627000053, hazardous cargo" for a booking that is NOT hazardous (bug 15).
-- Why: the app saves non-hazardous cargo as 'Non-Haz', but the MSDS alert in rks_alerts() only treated '', 'None',
-- 'Not hazardous' and 'No' as non-hazardous, so every normal booking without an MSDS raised it.
-- Change: the MSDS alert only fires for cargo marked hazardous ('Haz', 'Hazardous', 'Yes'), matching the booking page.
-- Patches public.rks_alerts() in place (pg_get_functiondef + replace), keeping every later change. Safe to run twice.

do $do$
declare d text; n text;
  a constant text := 'coalesce(f.hazmat_status, '''') not in ('''', ''None'', ''Not hazardous'', ''No'')';
  b constant text := 'lower(coalesce(f.hazmat_status, '''')) in (''haz'', ''hazardous'', ''yes'')';
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if position(b in d) > 0 then raise notice '0947: already applied'; return; end if;
  if position(a in d) = 0 then raise exception '0947: the MSDS condition in rks_alerts was not found; nothing changed'; end if;
  n := replace(d, a, b);
  execute n;
end $do$;
