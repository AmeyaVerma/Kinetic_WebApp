-- 2282 (20 Dec 2026, fixes 2280 live): the database refuses a DELETE with no WHERE (safe-update guard), so saving split bills failed
-- on the first run. The temporary hand-choice list is now emptied with "where true". (2280's file has the same fix for a fresh database.)
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '2282: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.patch_fn('public.zoho_bill_lines_ingest(uuid, jsonb)'::regprocedure, $o$delete from _keep;$o$, $n$delete from _keep where true;$n$, 1);
