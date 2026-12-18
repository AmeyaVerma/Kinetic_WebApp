-- 1207 proof: read-only checks after applying 1207_portal_emails.sql (after 1200 and 1203).

-- 1. One sender row per company. RKS has system@rks-global.com; Kinetic has no sender yet (open decision Q5).
select t.portal_code, c.from_address, c.from_name, c.portal_url, c.subject_prefix
  from public.company_email_settings c join public.tenants t on t.id = c.tenant_id order by 1;
-- expect kinetic | null | Kinetic Line | https://kinetic.shippingdesk.in ; rks | system@rks-global.com | RKS Global Logistics | https://rks.shippingdesk.in

-- 2. RLS is on and there is no write policy.
select relrowsecurity from pg_class where relname = 'company_email_settings';                         -- expect true
select policyname, cmd from pg_policies where tablename = 'company_email_settings';                   -- expect one select policy only

-- 3. The outbox has the sender columns.
select column_name from information_schema.columns
 where table_schema = 'public' and table_name = 'notification_outbox' and column_name in ('from_address', 'from_name', 'reply_to', 'link');
-- expect 4 rows

-- 4. Who can call what.
select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon_can, has_function_privilege('authenticated', p.oid, 'execute') as user_can
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('portal_notify', 'portal_notify_party', 'portal_email_on', 'portal_email_prefs',
                                              'set_portal_email_pref', 'set_company_email_settings')
 order by 1;
-- expect anon_can false on all; user_can false for portal_notify, portal_notify_party, portal_email_on; true for the other three

-- 5. Both triggers are on portal_thread_messages.
select tgname from pg_trigger where tgrelid = 'public.portal_thread_messages'::regclass and not tgisinternal order by 1;
-- expect portal_message_to_staff, portal_staff_reply_notify

-- 6. Manual, inside a transaction that is rolled back (begin; ... rollback;), on a Supabase branch:
--    staff_portal_reply(<an RKS thread>, 'Your box is out', false)
--      -> one notifications row for each login of that party, type request_reply, link /requests
--      -> one notification_outbox row each, status Queued, from_address system@rks-global.com,
--         subject 'RKS Global Logistics: New reply on "..."', link https://rks.shippingdesk.in/requests
--    staff_portal_reply(<the same thread>, 'note', true)        -> no new rows anywhere
--    staff_portal_reply(<a Kinetic agent thread>, 'Done', false)
--      -> notifications row with link /agent/messages; outbox row status Skipped, last_error 'No sender chosen for this company yet.'
--    as that portal login: set_portal_email_pref('request_reply', false), then reply again -> bell row, no outbox row
--    as a portal login: portal_new_thread(...) -> company Admins get an approval_waiting bell row linking /portal-requests
--    as a Kinetic agent: portal_email_prefs() -> its own email list (agents have no company, this used to say 'Portal logins only.')
--    as an RKS customer: set_portal_email_pref('gate_move', true)  -> 'Unknown email type.' (agent only)
--    as a non-Admin staff member: set_company_email_settings(...)  -> 'Only an Admin can change the company sender.'
