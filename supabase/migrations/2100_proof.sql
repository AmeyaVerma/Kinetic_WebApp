-- 2100 proof: run on live in a block that is rolled back, so nothing stays. Applies 2100 and checks it.
begin;
\i supabase/migrations/2100_rks_zoho_late.sql
create temp table proof(n int, what text, ok boolean, detail text);
insert into proof select 1, 'function is there', count(*) = 1, null from pg_proc where pronamespace = 'public'::regnamespace and proname = 'fin_zoho_late';
insert into proof select 2, 'anon cannot call it', not has_function_privilege('anon', 'public.fin_zoho_late()', 'execute'), null;
insert into proof select 3, 'no sell, rebate, cost, GP or margin column', not exists (
  select 1 from pg_proc p, unnest(coalesce(p.proargnames, '{}')) a where p.proname = 'fin_zoho_late' and a ~* '(sell|rate|rebate|cost|gp|margin|profit|buy)'), null;
-- as an RKS Admin (Ameya) and as Sudarshan (Sales register + Purchases boxes)
select set_config('request.jwt.claims', '{"sub":"03fa248f-d9df-4be8-b43b-8e43d22c40e2","role":"authenticated"}', true);
set local role authenticated;
create temp table r_admin as select * from public.fin_zoho_late();
reset role;
select set_config('request.jwt.claims', '{"sub":"be7d3715-3883-4584-82d2-323e96d64cc8","role":"authenticated"}', true);
set local role authenticated;
create temp table r_sud as select * from public.fin_zoho_late();
reset role;
insert into proof select 4, 'Admin sees invoices and purchases', count(distinct side) = 2, string_agg(distinct side, ', ') from r_admin;
insert into proof select 5, 'Sudarshan sees the same rows', (select count(*) from r_sud) = (select count(*) from r_admin), (select count(*) from r_sud)::text;
insert into proof select 6, 'deadline is 15 days or month end, whichever first', bool_and(deadline = least(doc_date + 15, (date_trunc('month', doc_date) + interval '1 month - 1 day')::date)), null from r_admin;
select * from proof order by n;
rollback;
