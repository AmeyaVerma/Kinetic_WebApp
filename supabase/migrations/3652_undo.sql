-- Undo 3652: no our copy, no Prepaid or Collect check, no agent without an agreement in the note.
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3652 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_settlement_our_copy(uuid);
delete from public._functions_before where migration = 3652;
notify pgrst, 'reload schema';
