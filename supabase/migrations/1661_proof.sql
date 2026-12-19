-- 1661 proof (read only): 'count differs' is allowed
select pg_get_constraintdef(oid) from pg_constraint where conname = 'bl_auto_one_doc_status_check';
