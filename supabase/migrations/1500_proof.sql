-- 1500 proof. 1: the pieces exist. 2: the lists per firm type (IEC added for a shipper). 3: status counts per company.
select to_regprocedure('public.kyc_required(text, text[], boolean)') req, to_regprocedure('public.party_kyc_row(uuid)') row_fn,
       to_regprocedure('public.party_kyc_many(uuid[])') many_fn, to_regprocedure('public.party_kyc(uuid)') one_fn,
       to_regprocedure('public.party_kyc_set(uuid, text, boolean)') set_fn,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'parties' and column_name like 'kyc_not_msme%') cols;
select f, string_agg(label, ', ' order by ord) from (values ('Private Limited'), ('LLP'), ('Proprietorship'), ('Partnership')) v(f)
  cross join lateral public.kyc_required(f, array['Customer','Shipper'], false) group by f;
select left(p.tenant_id::text, 8) tenant, k.status, count(*) from public.parties p cross join lateral public.party_kyc_row(p.id) k
 where 'Customer' = any(p.roles) group by 1, 2 order by 1, 2;
