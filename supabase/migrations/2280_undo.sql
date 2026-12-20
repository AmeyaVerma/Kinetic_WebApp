-- Run 2281_undo.sql first. 2280 undo: the run start goes back as it was, the line freight functions and the two tables go (the bill lines read from Zoho
-- and any Freight/Locals set by hand are lost; nothing in Zoho or in the bills themselves changes).
begin;
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '2280 undo: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.patch_fn('public.zoho_books_run_start(uuid, boolean)'::regprocedure, $n$ and public.zoho_bill_lines_pending(p_tenant) = 0 /*2280*/$n$, '', 1);
select pg_temp.patch_fn('public.zoho_books_run_start(uuid, boolean)'::regprocedure, $n$, 'lines_per_run', public.zoho_books_cfg('lines_per_run', '10')::int /*2280*/$n$, '', 1);
drop function if exists public.fin_line_freight_set(text, integer, text);
drop function if exists public.fin_line_freight_lines(uuid);
drop function if exists public.fin_line_freight(date, date, uuid);
drop function if exists public._line_freight_rows(uuid);
drop function if exists public._line_freight_admin();
drop function if exists public.zoho_bill_lines_ingest(uuid, jsonb);
drop function if exists public.zoho_bill_lines_need(uuid, integer);
drop function if exists public.zoho_bill_lines_pending(uuid);
drop function if exists public.zoho_bill_line_kind(text, text);
drop table if exists public.zoho_bill_lines;
drop table if exists public.zoho_bill_reads;
commit;
