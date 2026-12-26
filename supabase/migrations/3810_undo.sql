-- Undo 3810 (after undoing 3830, 3824 to 3820, 3812 and 3811). The record of what was sent to customers on NVOCC bookings, with their BL draft answers, and the typed shipping instructions are lost. The files stay in storage.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public._kl_portal_rows(), public._kl_portal_booking(text), public._kl_portal_docs(), public._kl_portal_doc_file(uuid), public._kl_portal_drafts(), public._kl_portal_decide_draft(uuid, boolean, text),
  public._kl_portal_boxes(), public._kl_portal_sheet(), public._kl_do_ask_state(uuid, uuid), public._portal_rules_on(uuid);
drop table if exists public.kl_portal_docs;
alter table public.portal_doc_asks drop column if exists form;
delete from public.kl_settings where key = 'portal_rules';
delete from public._functions_before where migration = 3810;
notify pgrst, 'reload schema';
