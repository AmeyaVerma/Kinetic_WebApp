-- Undo 3411. The approval lines already written to the history stay.
drop trigger if exists zz_log_approval on public.rks_invoice_approvals;
drop trigger if exists zz_log_approval on public.rks_invoice_approval_steps;
drop trigger if exists zz_log_approval on public.rks_invoice_approval_comments;
alter table public.audit_log alter column device drop default;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3411 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3411;
drop function if exists public.tg_log_invoice_approval();
drop function if exists public._log_invoice_approval(uuid, text, uuid, jsonb);
drop function if exists public._invoice_approval_history(uuid);
drop function if exists public._audit_who(uuid, text, text, jsonb, jsonb, timestamptz);
drop function if exists public._audit_by_system(text, text, jsonb, jsonb, timestamptz);
drop function if exists public._request_device();
-- the approval words leave the allowed list only when no such line was written
do $c$ declare d text; begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conrelid = 'public.audit_log'::regclass and conname = 'audit_log_action_check';
  if not exists (select 1 from public.audit_log where action like 'APPROVAL\_%') then
    alter table public.audit_log drop constraint audit_log_action_check;
    execute 'alter table public.audit_log add constraint audit_log_action_check ' || replace(d, 'APPROVAL_SENT,APPROVAL_APPROVED,APPROVAL_REJECTED,APPROVAL_COMMENT,APPROVAL_TAKEN_BACK,APPROVAL_CHANGED,APPROVAL_PRE_APPROVED,APPROVAL_PRE_UNDONE,', '');
  end if;
end $c$;
