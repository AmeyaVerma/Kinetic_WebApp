-- Undo 3050: the Company report stops using the uploaded invoices' own amounts. The columns stay, so nothing read or checked is lost.
do $u$ declare d text := pg_get_functiondef('public.md_company_report()'::regprocedure); begin
  execute replace(d, '''rd'', case when d.inv_total > 0 then', '''rd'', case when false then');
end $u$;
create or replace function public._purchase_buy_note(p_doc uuid) returns text language sql stable security definer set search_path to 'public' as $$ select null::text $$;
