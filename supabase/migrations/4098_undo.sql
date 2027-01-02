-- Takes back 4098: the invoices of a Kinetic NVOCC booking are filled and checked from the local charges of the port again. What was saved per booking is kept as booking_locals_kept_4098. Invoices keep their lines.
set local lock_timeout = '5s';
do $g$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4098) then raise exception '4098 is not on this database. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4098 and signature <> '(done)' loop execute r.body; end loop;
  if to_regclass('public.booking_locals_kept_4098') is null then create table public.booking_locals_kept_4098 as table public.booking_locals; else insert into public.booking_locals_kept_4098 select * from public.booking_locals; end if;
  alter table public.booking_locals_kept_4098 enable row level security; revoke all on public.booking_locals_kept_4098 from public, anon, authenticated;
end $g$;
drop function public.booking_locals_save(uuid, jsonb, int), public.booking_locals_get(uuid), public._bk_locals_shut(uuid), public._bk_locals_fill(uuid, uuid, date, uuid, jsonb), public._bk_locals_agreed(uuid, uuid, timestamptz), public._bk_locals_on(uuid, uuid, timestamptz), public._bk_locals(uuid, uuid, timestamptz), public._bk_locals_start(uuid, uuid), public._bk_local_row(uuid, jsonb);
drop table public.booking_locals;
delete from public._functions_before where migration = 4098;
notify pgrst, 'reload schema';
