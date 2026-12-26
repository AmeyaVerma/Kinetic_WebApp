-- Undo 3752: the approvals as they were.
drop trigger if exists a0_approval_not_forged on public.approvals;
drop function if exists public.tg_approval_not_forged();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3752 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3752;
notify pgrst, 'reload schema';
