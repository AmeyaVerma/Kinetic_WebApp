-- Undo 3820 (after undoing 3830 and 3824 to 3821): no sending of documents and BL drafts, and a House BL does not wait for the customer. What was sent stays recorded in kl_portal_docs until 3810 is undone; the files stay in storage.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists kl_portal_docs_audit on public.kl_portal_docs;
drop trigger if exists kl_do_void_portal on public.kl_delivery_orders;
drop trigger if exists kl_bl_cancelled_portal on public.bls;
drop trigger if exists kl_bl_amended_portal on public.bl_amendments;
drop trigger if exists zz_kl_portal_party_changed on public.bookings;
drop policy if exists "portal docs insert do desk" on storage.objects;
drop policy if exists "portal docs read nvocc" on storage.objects;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3820 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_portal_doc_send(uuid, uuid, text, uuid, text, text), public.kl_portal_doc_hide(uuid), public.kl_portal_docs_staff(uuid), public.kl_bl_draft_mail_tick(uuid, boolean),
  public._kl_bl_customer_ok(uuid), public._kl_bl_customer_text(uuid, uuid, jsonb), public._kl_draft_stamp(uuid), public._kl_draft_text(uuid, jsonb), public._kl_bl_mark(uuid, text), public._kl_bl_unapprove(uuid, text),
  public._kl_bl_issued(uuid), public._kl_portal_mine(), public._kl_portal_on(uuid), public.tg_kl_do_void_portal(), public.tg_kl_bl_cancelled_portal(), public.tg_kl_bl_amended_portal(), public.tg_kl_portal_party_changed(), public._kl_bl_draft_state(uuid);
delete from public._functions_before where migration = 3820;
notify pgrst, 'reload schema';
