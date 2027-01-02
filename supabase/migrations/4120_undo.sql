-- Takes back 4120. Run 4121_undo.sql first, and put the website back first: it reads through these functions.
set local lock_timeout = '5s';
do $g$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4120) then raise exception '4120 is not on this database. Nothing was changed.'; end if;
  if exists (select 1 from public.sea_ports where from_list is not null) then raise exception 'The ports of the UN list are still there. Run 4121_undo.sql first. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4120 and signature <> '(done)' loop execute r.body; end loop;
end $g$;
drop function public.sea_port_search(text, int, int), public.sea_ports_known(text[], text[]), public.sea_port_countries();
drop policy list_rows_own_company on public.sea_ports;
drop index public.sea_ports_own_name_idx, public.sea_ports_own_code_idx, public.sea_ports_own_bracket_idx, public.sea_ports_upper_name_idx, public.sea_ports_upper_code_idx, public.sea_ports_main_idx;
alter table public.sea_ports drop column find, drop column other_names, drop column minor, drop column from_list;
delete from public._functions_before where migration = 4120;
notify pgrst, 'reload schema';
