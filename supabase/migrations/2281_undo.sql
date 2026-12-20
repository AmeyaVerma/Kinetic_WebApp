-- 2281 undo: the tick calls the sync only while document details wait, as before.
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '2281 undo: % has % match(es), expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.patch_fn('public.zoho_books_tick()'::regprocedure,
  $n$or ((public.zoho_books_detail_pending(v_t) + public.zoho_bill_lines_pending(v_t)) > 0 /*2281*/$n$,
  $o$or (public.zoho_books_detail_pending(v_t) > 0$o$, 1);
