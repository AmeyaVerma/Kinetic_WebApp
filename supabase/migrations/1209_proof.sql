-- 1209 proof: read-only checks after applying 1209_portal_profile.sql (after 1203, 1204 and 1207).

-- 1. Masking keeps only the last four characters.
select public.portal_mask('27AAACR1234M1Z5'), public.portal_mask('ABC'), public.portal_mask(null);
-- expect •••••••••••M1Z5 | ••• | null

-- 2. The new columns and table exist; saved parties has RLS on with one staff read policy.
select column_name from information_schema.columns where table_schema = 'public' and table_name = 'party_documents'
   and column_name in ('doc_kind', 'expires_on', 'from_portal', 'review_status', 'review_note', 'reviewed_at');   -- expect 6 rows
select relrowsecurity from pg_class where relname = 'portal_saved_parties';                                       -- expect true
select policyname, cmd from pg_policies where tablename = 'portal_saved_parties';                                 -- expect one select policy

-- 3. The party-documents storage policies.
select policyname, cmd from pg_policies where schemaname = 'storage' and policyname like 'party-documents%' order by 1;
-- expect delete, insert, portal insert, read

-- 4. Who can call what.
select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon_can, has_function_privilege('authenticated', p.oid, 'execute') as user_can
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('portal_profile', 'portal_kyc_add', 'staff_kyc_decide', 'portal_saved_parties_list',
       'portal_saved_party_save', 'portal_saved_party_delete', 'portal_invite', 'party_folder_readable', 'portal_kyc_folder_mine')
 order by 1;
-- expect anon_can false and user_can true on all

-- 5. Manual, on a Supabase branch, inside begin; ... rollback;
--    as staff: party documents list, upload and download exactly as before.
--    as an RKS customer Admin:
--      portal_profile() -> company with iec/gstin/pan masked, documents only from_portal or doc_kind set, people of own company only
--      upload to party-documents <own party>/portal/x.pdf -> works; to <own party>/x.pdf or <another party>/portal/x.pdf -> refused
--      read <own party>/<staff file> -> refused; read <own party>/portal/x.pdf -> works
--      portal_kyc_add('<own party>/portal/x.pdf', 'GST certificate', 'GST', '2027-03-31') -> Waiting; company Admins get a bell row
--      portal_invite('Asha', 'asha@example.com', 'Accounts') -> a Pending portal_login_requests row with party_id set and an approval
--      portal_invite(..., 'Gate moves') -> 'Pick a role.'
--    as an RKS customer Viewer: portal_kyc_add(...) and portal_invite(...) refused
--    as staff: staff_kyc_decide(<that row>, false, 'Expired copy') -> Rejected; the customer's logins get an upload_decided bell row
--    as a Kinetic agent Admin: portal_profile() has no documents and no bank or compliance fields;
--      portal_invite('Ravi', 'ravi@example.com', 'Gate moves') -> a request with agent_id set and party_id null
--    as a Kinetic customer: portal_saved_party_save(null, 'Shipper', 'ACME', ...) -> id; portal_saved_parties_list() shows it;
--      another company's login does not see it
