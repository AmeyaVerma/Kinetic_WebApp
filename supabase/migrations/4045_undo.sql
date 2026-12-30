-- Undo 4045: takes the lists on My page away. It stops when anybody has typed or imported something, so that nothing is lost.
set local lock_timeout = '5s';
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 4045 and signature = '(done)') then raise exception '4045 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.my_lists) then raise exception '4045: people have lists. Put the website back and leave the lists where they are.'; end if;
end $u$;
drop function public.my_list_add_customer(uuid, jsonb), public.my_list_import_sheet(text, text, text, jsonb, jsonb);
drop table public.my_list_remarks, public.my_list_rows, public.my_list_customers, public.my_lists;
drop function public._my_list_last_called(), public._my_lists_ok();
delete from public._functions_before where migration = 4045;
notify pgrst, 'reload schema';
