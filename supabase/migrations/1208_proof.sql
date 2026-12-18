-- 1208 proof: read-only checks after applying 1208_portal_payment_proofs.sql.

-- 1. The bucket exists and is private.
select id, public, file_size_limit from storage.buckets where id = 'portal-payment-proofs';  -- expect one row, public = false

-- 2. Exactly the two policies, no update or delete.
select policyname, cmd from pg_policies
 where schemaname = 'storage' and tablename = 'objects' and policyname like 'portal-payment-proofs%'
 order by policyname;  -- expect "insert" (INSERT) and "read" (SELECT) only

-- 3. Manual, as an RKS portal customer on rks.shippingdesk.in (x-sd-company: rks):
--    upload to {rks tenant}/payment-proofs/{own unpaid invoice}/x.pdf  -> allowed
--    upload to {rks tenant}/payment-proofs/{another party's invoice}/x.pdf -> refused
--    upload to {kinetic tenant}/payment-proofs/...                       -> refused
--    list the bucket                                                       -> only own uploads
