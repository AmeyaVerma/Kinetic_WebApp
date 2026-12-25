-- 2085 undo: takes ZOHO_DOC_BOOKING off the allowed list again (fails if such audit rows exist; they are not deleted here).
do $u$
declare v_def text;
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'audit_log_action_check' and conrelid = 'public.audit_log'::regclass;
  if v_def not like '%''ZOHO_DOC_BOOKING''%' then raise notice '2085 undo: nothing to undo.'; return; end if;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute 'alter table public.audit_log add constraint audit_log_action_check ' || replace(v_def, ', ''ZOHO_DOC_BOOKING''::text', '');
end $u$;
