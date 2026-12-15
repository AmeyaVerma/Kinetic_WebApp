-- 1203 proof: read-only checks after applying 1203_portal_threads.sql.

-- 1. Both tables have row-level security on.
select relname, relrowsecurity from pg_class where relname in ('portal_threads', 'portal_thread_messages');  -- expect true, true

-- 2. No policy lets a portal login read or write the tables directly (portal reaches them only through functions).
select tablename, policyname, cmd, qual from pg_policies where tablename in ('portal_threads', 'portal_thread_messages') order by 1, 2;
-- expect only the four "staff ..." policies, each with is_staff()

-- 3. The portal functions are not open to anon.
select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon_can
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('rks_portal_threads', 'rks_portal_thread_messages', 'rks_portal_new_thread', 'rks_portal_reply');
-- expect anon_can = false on all four

-- 4. Manual, as an RKS portal customer on rks.shippingdesk.in:
--    rks_portal_new_thread(own shipment ref, 'Delivery date', 'When will it arrive?')  -> returns an id
--    rks_portal_new_thread('another party''s ref', ...)                                  -> "That shipment was not found."
--    a staff note (internal = true) on that thread does not appear in rks_portal_thread_messages
--    rks_portal_thread_messages(another party's thread)                                   -> no rows
