-- Undo 3667: Delete as it was before (any day, sent or not).
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3667 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3667;
drop function if exists public.rks_admin_delete_invoice(uuid, text, text, boolean);
revoke all on function public.rks_admin_delete_invoice(uuid, text, text) from public, anon;
grant execute on function public.rks_admin_delete_invoice(uuid, text, text) to authenticated, service_role;
drop function if exists public._rks_tax_invoice_kept_why(uuid);
notify pgrst, 'reload schema';
