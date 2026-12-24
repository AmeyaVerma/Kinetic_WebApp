-- Undo 3412. Refusals already stored stay, so the kind "refused" stays allowed for them; nothing is deleted.
drop function if exists public.repeated_refusals(integer);
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3412 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3412;
do $c$ begin
  if not exists (select 1 from public.client_errors where kind = 'refused') then
    alter table public.client_errors drop constraint if exists client_errors_kind_check;
    alter table public.client_errors add constraint client_errors_kind_check check (kind = any (array['error', 'unhandled_rejection', 'request_failed']));
  end if;
end $c$;
