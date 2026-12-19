-- 1980 proof: run on live in a block that is rolled back, so nothing stays. Applies 1980 and checks it.
begin;
\i supabase/migrations/1980_rks_staff_finance.sql
create temp table proof(n int, what text, ok boolean, detail text);
insert into proof select 1, 'functions are there', count(*) = 5, string_agg(proname, ', ')
  from pg_proc where pronamespace = 'public'::regnamespace and proname in ('fin_staff_ar', 'fin_staff_ap', 'fin_staff_receipts', '_fin_staff_zoho_status', 'zoho_bank_lines_staff');
insert into proof select 2, 'new boxes are not profit keys', bool_and(not public.profit_key(key)), string_agg(key, ', ')
  from public.access_catalogue where key in ('fin.sales_register.view', 'fin.sales_register.use', 'fin.bank.view');
insert into proof select 3, 'only Sudarshan got them', count(*) = 2 and bool_and(user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8'), count(*)::text
  from public.access_grants where key in ('fin.sales_register.view', 'fin.sales_register.use', 'fin.bank.view');
insert into proof select 4, 'anon cannot call them', not has_function_privilege('anon', 'public.fin_staff_ar(text,date,date)', 'execute')
  and not has_function_privilege('anon', 'public.zoho_bank_lines_staff(date,date)', 'execute')
  and not has_function_privilege('authenticated', 'public._fin_staff_zoho_status(text,numeric,numeric,date)', 'execute'), null;
insert into proof select 5, 'no sell, rebate, cost, GP or margin column', not exists (
  select 1 from pg_proc p, unnest(coalesce(p.proargnames, '{}')) a
   where p.pronamespace = 'public'::regnamespace and p.proname in ('fin_staff_ar', 'fin_staff_ap', 'fin_staff_receipts', 'zoho_bank_lines_staff')
     and a ~* '(sell|rate|rebate|cost|gp|margin|profit|buy)'), null;
insert into proof select 6, 'no balance column in the staff bank lines', not exists (
  select 1 from pg_proc p, unnest(coalesce(p.proargnames, '{}')) a where p.proname = 'zoho_bank_lines_staff' and a ~* 'balance'), null;
select * from proof order by n;
rollback;
