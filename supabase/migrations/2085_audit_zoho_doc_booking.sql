-- 2085 (19 Dec, Ameya: "add an option to link the booking in the purchase list", then "in payment history here too").
-- Linking a Zoho bill or invoice to a booking (zoho_books_pick, SQL 1950) writes an audit row with action ZOHO_DOC_BOOKING, but
-- audit_log's action check does not allow it, so every link fails today ("violates check constraint audit_log_action_check"),
-- on the new Purchase register and Payables links and on Finance > Zoho by booking alike. Found by a rolled-back test as Sudarshan.
-- Adds that one action to the allowed list; everything else on the list is unchanged. Undo: 2085_undo.sql.
do $m$
declare v_def text;
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'audit_log_action_check' and conrelid = 'public.audit_log'::regclass;
  if v_def is null then raise exception '2085: audit_log_action_check not found.'; end if;
  if v_def like '%''ZOHO_DOC_BOOKING''%' then raise notice '2085: already allowed.'; return; end if;
  if v_def !~ '::text\]\)\)\)$' then raise exception '2085: the check is not the expected shape; nothing changed.'; end if;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute 'alter table public.audit_log add constraint audit_log_action_check '
       || regexp_replace(v_def, '::text\]\)\)\)$', '::text, ''ZOHO_DOC_BOOKING''::text])))');
end $m$;
