-- 2282 undo (added 20 Dec 2026, stability check). 2282 only added "where true" to one DELETE inside zoho_bill_lines_ingest, so the
-- database's safe-update guard stops refusing it. Putting it back makes saving split bills fail again, so normally you do NOT run this:
-- to take the whole line-bill feature out, run 2281_undo.sql then 2280_undo.sql (2280_undo drops zoho_bill_lines_ingest, which covers 2282).
-- This file is only for putting the function back exactly as 2280 left it.
begin;
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '2282 undo: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.patch_fn('public.zoho_bill_lines_ingest(uuid, jsonb)'::regprocedure, $n$delete from _keep where true;$n$, $o$delete from _keep;$o$, 1);
commit;
