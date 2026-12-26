-- Undo 3802 (before undoing 3801 and 3800).
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists portal_since on public.portal_accounts;
drop trigger if exists zzz_portal_tax_needs_send on public.invoices;
drop trigger if exists zz_portal_doc_sent on public.ff_doc_files;
drop trigger if exists zz_portal_party_changed on public.ff_shipments;
drop function if exists public.rks_portal_hbl_drafts(), public.rks_portal_shipments();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3802 order by signature <> 'rks_portal_shipments()' loop execute r.body; end loop;
end $u$;
revoke all on function public.rks_portal_hbl_drafts(), public.rks_portal_shipments() from public, anon;
grant execute on function public.rks_portal_hbl_drafts(), public.rks_portal_shipments() to authenticated, service_role;
delete from public._functions_before where migration = 3802;
-- Tax Invoices that were waiting for their own press go back on the portal, as before 3802
select set_config('app.booking_close', '1', false), set_config('app.payment_report', '1', false);
alter table public.invoices disable trigger invoices_notify; -- the customer is not told of them again
update public.invoices i set published_to_portal = true from public.portal_proforma_kept k where k.invoice_id = i.id and not i.published_to_portal and i.deleted_at is null;
alter table public.invoices enable trigger invoices_notify;
select set_config('app.booking_close', '', false), set_config('app.payment_report', '', false);
select public._portal_put_back_old(3802); -- the HBL and DO files that 3802 took back show again; nobody is told
drop function if exists public._portal_paper_wait(uuid, text), public._portal_paper_ok(uuid, uuid, text), public._portal_stage(text), public._portal_take_back_old(int, uuid), public._portal_put_back_old(int);
drop function if exists public._release_blocked_full(uuid, uuid), public._unpaid_release_full(uuid, uuid), public._portal_hbl_wait(uuid), public._portal_newest_draft(uuid), public._portal_draft_locked(uuid), public.tg_portal_party_changed(), public.tg_portal_since(), public.tg_portal_tax_needs_send(), public.tg_portal_doc_sent(), public._portal_hold_line(text), public._portal_no_statement(uuid), public._portal_draft_open(uuid, timestamptz), public._portal_hbl_issued(uuid), public._portal_proforma_kept(uuid), public._portal_do_wait(uuid), public._portal_do_released(uuid), public._portal_do_sent(uuid);
drop table if exists public.portal_proforma_kept, public.portal_docs_taken_back;
alter table public.tenants drop column if exists portal_since;
notify pgrst, 'reload schema';
