-- 2281 (20 Dec 2026, follows 2280): the 10-minute Zoho tick also calls the sync while line bills wait to be split into freight and
-- locals (2280 only taught the run start; the tick decides whether to call at all).
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '2281: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.patch_fn('public.zoho_books_tick()'::regprocedure,
  $o$or (public.zoho_books_detail_pending(v_t) > 0$o$,
  $n$or ((public.zoho_books_detail_pending(v_t) + public.zoho_bill_lines_pending(v_t)) > 0 /*2281*/$n$, 1);
