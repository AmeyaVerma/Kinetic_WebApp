-- 1266 undo: takes INVOICE_DISCOUNT_ACCEPTED off the allowed list again (fails if such audit rows exist; delete is not done here).
do $u$
declare v_def text;
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'audit_log_action_check' and conrelid = 'public.audit_log'::regclass;
  if v_def not like '%INVOICE_DISCOUNT_ACCEPTED%' then raise notice '1266 undo: nothing to undo.'; return; end if;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute 'alter table public.audit_log add constraint audit_log_action_check ' || replace(v_def, ', ''INVOICE_DISCOUNT_ACCEPTED''::text', '');
end $u$;
