-- 1211 proof. Run after 1211_portal_email_events.sql on a Supabase branch (or live, with Ameya's yes). Read-only.
-- The behaviour checks (31 of them) ran on the scratch copy: tests/checks_1211.sql in the task notes; 106 of 106 passed.

-- 1. New functions exist; none is callable by a login or anon.
select p.proname, has_function_privilege('authenticated', p.oid, 'execute') as user_can, has_function_privilege('anon', p.oid, 'execute') as anon_can
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('portal_link_for', 'portal_notify_booking', 'portal_send_reminders',
       'tg_portal_hbl_draft_sent', 'tg_portal_ff_events', 'tg_portal_booking_eta', 'tg_portal_booking_document', 'tg_portal_request_decided')
 order by 1;
-- expect 8 rows; user_can and anon_can false on portal_link_for, portal_notify_booking, portal_send_reminders

-- 2. Triggers in place.
select tgrelid::regclass, tgname from pg_trigger
 where tgname in ('portal_hbl_draft_sent', 'portal_ff_events', 'portal_booking_eta', 'portal_booking_document', 'portal_request_decided') order by 2;
-- expect 5 rows

-- 3. The older outbox writer now routes portal logins.
select prosrc like '%portal_notify(p_tenant, p_user, v_type%' as routes_portal from pg_proc where proname = 'enqueue_notification';
-- expect true

-- 4. Manual, inside begin; ... rollback; on a branch: change the ETA on a test booking with a portal customer and check one
--    bell row (type eta_changed) for each of that customer's logins and none for staff; then rollback.
