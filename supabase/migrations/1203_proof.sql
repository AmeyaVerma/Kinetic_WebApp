-- 1203 proof: read-only checks after applying 1203_portal_threads.sql (and 1204 for the role checks).

-- 1. Both tables have row-level security on.
select relname, relrowsecurity from pg_class where relname in ('portal_threads', 'portal_thread_messages');  -- expect true, true

-- 2. No policy lets a portal login read or write the tables directly (portal reaches them only through functions).
select tablename, policyname, cmd, qual from pg_policies where tablename in ('portal_threads', 'portal_thread_messages') order by 1, 2;
-- expect only the three "staff ..." policies, each with is_staff(); no insert policy

-- 3. The bucket is private and has the four portal-request-files policies.
select id, public, file_size_limit from storage.buckets where id = 'portal-request-files';           -- expect public = false
select policyname, cmd from pg_policies where schemaname = 'storage' and policyname like 'portal-request-files%' order by 1;

-- 4. The functions are not open to anon; the helpers are not open to anyone but the server.
select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon_can, has_function_privilege('authenticated', p.oid, 'execute') as user_can
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('portal_threads_list', 'portal_thread_messages_list', 'portal_new_thread', 'portal_reply',
                                              'staff_portal_reply', 'portal_me_party', 'portal_me_agent', 'portal_owns_thread',
                                              'portal_thread_files', 'portal_thread_folder_mine');
-- expect anon_can = false on all; user_can = false for portal_me_party, portal_me_agent, portal_owns_thread and portal_thread_files

-- 5. Every request belongs to exactly one owner: a customer company or an agent.
select portal_kind, count(*) filter (where party_id is not null) as with_party, count(*) filter (where agent_id is not null) as with_agent, count(*)
  from public.portal_threads group by 1;   -- expect customer rows only with_party, agent rows only with_agent

-- 6. Manual, as an RKS portal customer on rks.shippingdesk.in:
--    portal_new_thread(own shipment ref, 'Delivery date', 'When will it arrive?')  -> returns an id
--    portal_new_thread('another party''s ref', ...)                                  -> "That shipment was not found."
--    upload a file to <rks id>/requests/<that id>/x.pdf, then portal_reply(id, '', '[{"path": ...}]')  -> works
--    upload to <rks id>/requests/<another party's thread id>/x.pdf                    -> refused by storage
--    staff_portal_reply(id, 'note', true) does not appear in portal_thread_messages_list
--    portal_thread_messages_list(another party's thread)                             -> no rows
-- 7. Manual, as a Kinetic customer on kinetic.shippingdesk.in: portal_new_thread(own booking ref, ...) -> returns an id.
--    As a Kinetic agent: portal_threads_list() shows only the agent's own threads, never the customer's, and portal_new_thread works for the agent too (it has no company).
