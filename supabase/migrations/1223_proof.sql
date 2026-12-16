-- 1223 proof: read-only. Every row should say true.
select 'the stale-save refusal no longer uses serialization_failure' as check,
  (select prosrc like '%Someone saved this step%' and prosrc not like '%serialization_failure%' from pg_proc where oid = 'public.save_ff_step(uuid,text,date,text,integer,jsonb)'::regprocedure) as ok
union all select 'the stale-save guard is still there',
  (select prosrc like '%Someone saved this step since you opened it%' from pg_proc where oid = 'public.save_ff_step(uuid,text,date,text,integer,jsonb)'::regprocedure);
