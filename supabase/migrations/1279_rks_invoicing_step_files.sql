-- 1279 (17 Dec, Ameya): every step in an RKS booking's "Invoicing and close" list takes several documents. (first numbered 1278; renumbered because invoice PDFs took 1278 the same day)
-- The line and customer invoice steps and Payment received already keep any number of files in their own document slots
-- (LINE_FREIGHT_INV, LINE_LOCAL_INV, CUST_FREIGHT_INV, CUST_LOCAL_INV, PAYMENT_PROOF), so they need no change here.
-- "Draft pushed to Zoho Books" and "Close shipment" have no slot and add_ff_step_file refused them ("This step does not take files.").
-- This lets RKS bookings add step files on those two steps too. Kinetic keeps the refusal (the work is RKS only).
-- Only the one named line changes; it must be found exactly once or nothing changes.
-- Undo copy of the full definition kept in public._functions_1279_before (closed to logins); 1279_undo.sql puts it back.

create table if not exists public._functions_1279_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname = 'add_ff_step_file';
revoke all on public._functions_1279_before from anon, authenticated;
alter table public._functions_1279_before enable row level security; -- no policies: only the database owner reads it

do $m$
declare
  v_def text; v_new text;
  v_old_text text := 'if st.is_closing or st.code in (''imp_zoho_draft'', ''exp_zoho_draft'') then raise exception ''This step does not take files.''';
  v_new_text text := 'if (st.is_closing or st.code in (''imp_zoho_draft'', ''exp_zoho_draft'')) and not public.is_rks_tenant(s.tenant_id) then raise exception ''This step does not take files.''';
begin
  if (select count(*) from public._functions_1279_before) <> 1 then raise exception '1279: expected 1 function copy, found %.', (select count(*) from public._functions_1279_before); end if;
  select def into v_def from public._functions_1279_before;
  if (length(v_def) - length(replace(v_def, v_old_text, ''))) / length(v_old_text) <> 1 then
    raise exception '1279: add_ff_step_file does not contain the expected text exactly once; nothing changed.';
  end if;
  v_new := replace(v_def, v_old_text, v_new_text);
  execute v_new;
end $m$;
