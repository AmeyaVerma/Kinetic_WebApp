-- Undo 3210: the several tab stops; the advice file is asked for on a bank match again
drop function if exists public.bank_match_many(text, jsonb);
drop function if exists public.bank_open_docs(text, text);
do $x$ declare d text := pg_get_functiondef('public.guard_rks_receipt()'::regprocedure); begin execute replace(d, ' and coalesce(current_setting(''app.bank_match'', true), '''') <> ''1''', ''); end $x$;
