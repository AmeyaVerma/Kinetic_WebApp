-- Undo 3803 (before undoing 3802). The activity record is dropped with it.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists portal_login_room on public.portal_accounts;
drop trigger if exists portal_login_max on public.parties;
drop policy if exists "portal login requests start waiting" on public.portal_login_requests;
drop trigger if exists zz_portal_activity on public.ff_hbl_draft_reviews;
drop trigger if exists zz_portal_activity on public.invoices;
drop trigger if exists zz_portal_activity on public.portal_thread_messages;
drop trigger if exists zz_portal_activity on public.party_documents;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3803 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3803;
drop function if exists public.portal_must_change_password(), public.portal_view_as_start(uuid), public.portal_staff_overview(uuid), public.portal_login_limit_raise(uuid), public.portal_staff_login_reset_check(uuid), public.portal_staff_logins_close(uuid),
  public.portal_staff_all_logins(), public.portal_log(text, text), public.rks_portal_send_paper(text, text, jsonb, uuid), public.staff_doc_ask_reject(uuid, text), public.staff_portal_papers_held(uuid), public._portal_must_change(uuid), public.portal_temp_password_mark(uuid, uuid),
  public._portal_me(), public._portal_view_as(), public._portal_login_room(uuid), public._portal_note(uuid, uuid, uuid, text, text), public._portal_alert(uuid, text), public.tg_portal_activity(), public.tg_portal_login_room(), public.tg_portal_login_max();
drop table if exists public.portal_temp_passwords, public.portal_activity;
alter table public.parties drop column if exists portal_login_max;
alter table public.portal_login_requests drop column if exists made_at;
notify pgrst, 'reload schema';
