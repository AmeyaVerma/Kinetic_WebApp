-- Rolled-back proof for 0720. Run in the SQL editor as the owner; everything is undone at the end.
begin;
-- as an RKS Admin
select set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true);
set local role authenticated;
-- BEFORE (old definitions): time them
\timing on
select count(*) as old_pairs from public.party_merge_proposals();          -- about 50 s
create temp table old_pairs as select a_id, b_id, reason from public.party_merge_proposals();
reset role;
\i 0720_perf_12dec.sql
select set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true);
set local role authenticated;
select count(*) as new_pairs from public.party_merge_proposals();          -- about 0.1 s
select (select count(*) from (select a_id, b_id, reason from public.party_merge_proposals() except select * from old_pairs) x) as only_new,
       (select count(*) from (select * from old_pairs except select a_id, b_id, reason from public.party_merge_proposals()) x) as only_old;  -- expect 0 and 0
select * from public.readiness_checks();                                    -- about 1 s, was 50 s
select * from public.rks_at_risk();                                         -- compare the 5 rows with the old output
select count(*) from public.vessels;                                        -- about 30 ms, was 3.3 s
rollback;
