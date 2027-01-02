-- Takes back 4096: every customer's Local invoice starts from the local charges of the port again. Invoices already made keep their lines.
set local lock_timeout = '5s';
do $g$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4096) then raise exception '4096 is not on this database. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4096 and signature <> '(done)' loop execute r.body; end loop;
end $g$;
drop function public.lc_past_invoices(uuid, uuid, uuid), public._lc_past_fill(uuid, uuid, uuid, date, uuid, jsonb), public._lc_past_item(uuid, uuid, text, text), public._lc_past_on(uuid, uuid, uuid), public._lc_past(uuid, uuid, uuid, uuid, timestamptz), public._lc_place(text);
drop table public.lc_from_past;
delete from public._functions_before where migration = 4096;
notify pgrst, 'reload schema';
