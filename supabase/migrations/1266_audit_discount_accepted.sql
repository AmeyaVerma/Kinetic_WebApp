-- 1266 (KR3 finding, 16 Dec): request_invoice_discount (1161) writes audit action INVOICE_DISCOUNT_ACCEPTED, but audit_log's
-- action check does not allow it, so "Save discount reason" fails on RKS today (0 discount reasons ever saved) and would fail at Kinetic.
-- Adds that one action to the allowed list; everything else on the list is unchanged.
do $m$
declare v_def text;
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'audit_log_action_check' and conrelid = 'public.audit_log'::regclass;
  if v_def is null then raise exception '1266: audit_log_action_check not found.'; end if;
  if v_def like '%INVOICE_DISCOUNT_ACCEPTED%' then raise notice '1266: already allowed.'; return; end if;
  if v_def not like '%''PURCHASE_INVOICE_EDITED''::text])))' then raise exception '1266: the check is not the expected one; nothing changed.'; end if;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute 'alter table public.audit_log add constraint audit_log_action_check '
       || replace(v_def, '''PURCHASE_INVOICE_EDITED''::text])))', '''PURCHASE_INVOICE_EDITED''::text, ''INVOICE_DISCOUNT_ACCEPTED''::text])))');
end $m$;
