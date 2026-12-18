-- 1380 proof. 1: the pieces exist. 2: what the merge did (clash = both kept, different rate). 3: RKS and Kinetic side by side;
-- every line should read same = true. 4: Fedrex untouched.
select to_regprocedure('public.fx_sister_tenant(uuid)') sister_fn,
       (select count(*) from pg_trigger where tgrelid = 'public.fx_rates'::regclass and tgname = 'zz_fx_mirror_sister') mirror_trigger,
       (select count(*) from pg_policies where schemaname = 'storage' and policyname = 'fx proof files read sister company') proof_read_rule;
select kind, tbl, rate_date, currency, rks_rate, kinetic_rate, before ->> 'proof_path' as kinetic_proof_before from public._fx_merge_1380 order by rate_date desc, kind;
select coalesce(r.rate_date, k.rate_date) rate_date, coalesce(r.currency, k.currency) currency, r.rate_inr rks, k.rate_inr kinetic,
       r.proof_name rks_proof, k.proof_name kinetic_proof,
       (r.rate_inr, r.source, r.entered_by, r.proof_path, r.proof_name, r.proof_uploaded_at, r.created_at)
         is not distinct from (k.rate_inr, k.source, k.entered_by, k.proof_path, k.proof_name, k.proof_uploaded_at, k.created_at) same
  from (select * from public.fx_rates where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430') r
  full join (select * from public.fx_rates where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd') k
    on k.rate_date = r.rate_date and k.currency = r.currency
 order by 1 desc, 2;
select count(*) fedrex_rates from public.fx_rates where tenant_id = '20a3e5df-6695-4991-9d50-5f7cadbd57f8';
