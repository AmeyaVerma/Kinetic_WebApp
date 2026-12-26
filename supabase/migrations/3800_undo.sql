-- Undo 3800. Mail ticks stay in ff_hbl_draft_reviews as approvals; only "by mail / ticked by" is dropped.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.rks_hbl_draft_reviews(uuid);
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3800 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3800;
revoke all on function public.rks_hbl_draft_reviews(uuid) from public, anon;
grant execute on function public.rks_hbl_draft_reviews(uuid) to authenticated;
drop function if exists public.rks_hbl_draft_mail_tick(uuid, boolean);
drop function if exists public.rks_payment_report_reject(uuid, text);
drop function if exists public.rks_portal_report_payments(jsonb, date, text, text);
drop function if exists public.rks_portal_bank();
drop function if exists public.portal_receipts();
drop function if exists public.rks_portal_payable();
drop function if exists public._portal_report_open(uuid);
alter table public.ff_hbl_draft_reviews drop column if exists decided_via, drop column if exists recorded_by_name;
notify pgrst, 'reload schema';
