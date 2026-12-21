-- Proof for 2452: the check now allows Express.
select pg_get_constraintdef(oid) like '%Express%' as express_allowed from pg_constraint where conname = 'bls_bl_type_check';
