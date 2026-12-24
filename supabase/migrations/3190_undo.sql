-- Undo 3190: zoho_begin_push sends the lines as they are again. The item links and the added items stay (audit_log, table invoice_items, shows each one).
do $x$ declare d text := pg_get_functiondef('public.zoho_begin_push(uuid)'::regprocedure); a text := 'if exists (select 1 from public.company_settings cs where cs.tenant_id = inv.tenant_id and cs.legal_name ~* ''^rks'') then -- 3190'; begin
  if position(a in d) = 0 then raise exception '3190 undo: not applied'; end if; execute replace(d, a, 'if false then -- 3190 undone'); end $x$;
