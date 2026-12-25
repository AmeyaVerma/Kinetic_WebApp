-- 1710 proof (read only): every line should say true.
select 'kl_rollovers exists' as check, to_regclass('public.kl_rollovers') is not null as ok
union all select 'kl_rollovers has RLS', (select relrowsecurity from pg_class where oid = 'public.kl_rollovers'::regclass)
union all select 'kl_rollovers has 4 policies', (select count(*) = 4 from pg_policies where schemaname = 'public' and tablename = 'kl_rollovers')
union all select 'kl_roll_over exists', to_regprocedure('public.kl_roll_over(uuid,int,text,text,text,text,text,date,date,text,text,text,text)') is not null
union all select 'kl_roll_over runs as the caller', not (select prosecdef from pg_proc where oid = to_regprocedure('public.kl_roll_over(uuid,int,text,text,text,text,text,date,date,text,text,text,text)'))
union all select 'anon cannot run kl_roll_over', not has_function_privilege('anon', 'public.kl_roll_over(uuid,int,text,text,text,text,text,date,date,text,text,text,text)', 'execute')
union all select 'noon IST keeps the day', (public._kl_noon_ist('2026-12-19') at time zone 'Asia/Kolkata')::date = date '2026-12-19';
