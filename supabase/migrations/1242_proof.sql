-- 1242 proof: read-only checks after applying 1242_si_in_hbl_only_mandatory.sql. Every row should say true.
-- Runs inside a transaction that is rolled back, so nothing is kept.
begin;
select 'ff_missing_mandatory knows the SI rule' as check,
  (select prosrc like '%v_si%' and prosrc like '%''SI'' = any(have)%' from pg_proc where oid = 'public.ff_missing_mandatory(uuid)'::regprocedure) as ok
union all select 'without an SI an import still lists the MBL draft and the MBL',
  (select prosrc like '%not v_si and not (''MBL_DRAFT'' = any(have))%' and prosrc like '%not v_si and not (''MBL'' = any(have))%' from pg_proc where oid = 'public.ff_missing_mandatory(uuid)'::regprocedure)
union all select 'with an SI an export lists the HBL draft and the HBL, not "MBL or HBL"',
  (select prosrc like '%if v_si then%''HBL draft''%''HBL''%elsif%''MBL or HBL''%' from pg_proc where oid = 'public.ff_missing_mandatory(uuid)'::regprocedure)
union all select 'DO and Freight certificate are still mandatory on an import',
  (select prosrc like '%''DO''%''Freight certificate''%' from pg_proc where oid = 'public.ff_missing_mandatory(uuid)'::regprocedure);
rollback;
