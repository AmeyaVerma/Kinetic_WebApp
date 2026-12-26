-- Undo 3472 (before undoing 3471 and 3470).
drop trigger if exists portal_since on public.portal_accounts;
drop trigger if exists zzz_portal_tax_needs_send on public.invoices;
drop trigger if exists zz_portal_doc_sent on public.ff_doc_files;
drop function if exists public.rks_portal_hbl_drafts();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3472 loop execute r.body; end loop;
end $u$;
revoke all on function public.rks_portal_hbl_drafts() from public, anon;
grant execute on function public.rks_portal_hbl_drafts() to authenticated;
delete from public._functions_before where migration = 3472;
-- Tax Invoices that were waiting for their own press go back on the portal, as before 3472
select set_config('app.booking_close', '1', false), set_config('app.payment_report', '1', false);
update public.invoices i set published_to_portal = true from public.portal_proforma_kept k where k.invoice_id = i.id and not i.published_to_portal and i.deleted_at is null;
select set_config('app.booking_close', '', false), set_config('app.payment_report', '', false);
drop function if exists public.tg_portal_since(), public.tg_portal_tax_needs_send(), public.tg_portal_doc_sent(), public._portal_hold_line(text), public._portal_hbl_issued(uuid), public._portal_proforma_kept(uuid);
drop table if exists public.portal_proforma_kept;
alter table public.tenants drop column if exists portal_since;
notify pgrst, 'reload schema';
