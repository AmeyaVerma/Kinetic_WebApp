-- Undo 1550 (no-dues certificates). Every no-dues status typed is lost; uploaded certificate files stay in the no-dues-files bucket
-- until deleted from the Storage page (Supabase does not let SQL delete stored files).
begin;
-- the bell branch
do $$
declare d text; n text; a int; b int;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  a := position(E'    union all\n    -- 1550:' in d);
  if a = 0 then raise notice 'rks_alerts has no 1550 branch'; return; end if;
  b := position(E'    union all\n    select ''quote_expiring''' in d);
  if b <= a then raise exception 'rks_alerts text not as expected; nothing changed'; end if;
  n := left(d, a - 1) || substr(d, b);
  execute n;
end $$;
drop policy if exists "no-dues-files read" on storage.objects;
drop policy if exists "no-dues-files insert" on storage.objects;
drop function if exists public.no_dues_for_party(uuid);
drop function if exists public.no_dues_banner();
drop function if exists public.no_dues_mark(text, text[], text, date, text, text, text);
drop function if exists public.no_dues_list(text);
drop function if exists public.no_dues_years();
drop function if exists public._no_dues_fys(uuid);
drop function if exists public._no_dues_parties(uuid, text);
drop function if exists public._no_dues_name_key(text);
drop function if exists public.no_dues_fy_of(date);
drop function if exists public.no_dues_fy_label(text);
drop function if exists public.no_dues_fy_start(text);
drop table if exists public.no_dues_certificates;
drop function if exists public.no_dues_can_use();
drop function if exists public.no_dues_can_see();
delete from public.access_grants where key in ('fin.no_dues.view', 'fin.no_dues.use');
delete from public.access_items where key in ('fin.no_dues.view', 'fin.no_dues.use');
delete from public.access_catalogue where key in ('fin.no_dues.view', 'fin.no_dues.use');
commit;
