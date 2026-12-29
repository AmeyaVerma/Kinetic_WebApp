-- Undo 4044: each approver gives only their own approval again. Approvals already given for somebody stay, with the giver's name; who they were for is kept in the comment.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4044 and signature = '(done)') then raise exception '4044 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4044 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public.rks_invoice_approval_decide_for(uuid, integer, boolean, text, text), public._rks_appr_may_for(uuid);
update public.rks_invoice_approval_steps set comment = concat_ws(' · ', comment, 'Given for ' || for_name) where for_name is not null;
alter table public.rks_invoice_approval_steps drop column for_name;
alter table public.rks_invoice_approval_rules drop column approves_for;
delete from public._functions_before where migration = 4044;
notify pgrst, 'reload schema';
