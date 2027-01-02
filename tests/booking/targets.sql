-- SQL 4092 (kr/169): targets of a month or a financial year, typed by Admins. Rolled back.
begin;
\ir ../payments/people.sql
delete from public.admin_figures;
select pg_temp.be('sud', 'rks'); select pg_temp.no($$select public.targets_save('fy2026', '[]')$$, 'for Admins');
select pg_temp.be('chi', 'kinetic'); select pg_temp.no($$select public.targets_save('fy2026', '[]')$$, 'for Admins');
select pg_temp.be('sid', 'fedrex'); select pg_temp.no($$select public.targets_save('fy2026', '[]')$$, 'for Admins');
select pg_temp.be('capt', 'rks');
select public.targets_save('fy2026', '[{"key":"target_teu","value":"450"},{"key":"target_profit","value":"25000"},{"key":"target_invoices","value":"60"},{"key":"target_customer_teu","who":"abc","value":"300"}]');
select pg_temp.eq('the year''s targets, one for a customer', (select string_agg(r.key || '=' || r.scope || '=' || r.value::int, ' ' order by r.key) from public.admin_figures_read() r), 'target_customer_teu=fy2026|abc=300 target_invoices=fy2026=60 target_profit=fy2026=25000 target_teu=fy2026=450');
select public.targets_save('2027-01', '[{"key":"target_teu","value":"40"}]'); select public.targets_save('fy2026', '[{"key":"target_teu","value":""},{"key":"target_invoices","value":"0"}]');
select pg_temp.eq('an empty or zero target is taken away, the month''s own stays', (select string_agg(r.key || '=' || r.scope, ' ' order by r.key, r.scope) from public.admin_figures_read() r), 'target_customer_teu=fy2026|abc target_profit=fy2026 target_teu=2027-01');
select pg_temp.no($$select public.targets_save('2027-13', '[]')$$, 'Choose a month'); select pg_temp.no($$select public.targets_save('2027', '[]')$$, 'Choose a month');
select pg_temp.no($$select public.targets_save('fy2026', '[{"key":"target_margin","value":"5"}]')$$, 'not a target'); select pg_temp.no($$select public.targets_save('fy2026', '[{"key":"target_customer_teu","value":"5"}]')$$, 'not a target');
select pg_temp.no($$select public.targets_save('fy2026', '[{"key":"target_teu","value":"9"},{"key":"target_profit","value":"-1"}]')$$, 'less than zero');
select pg_temp.eq('a save that fails keeps nothing of it', (select count(*) from public.admin_figures_read() r where r.key = 'target_teu' and r.scope = 'fy2026')::int, 0);
select public.admin_figure_save('credit_limit', 'x', 5); select public.admin_figure_save('margin_floor', '', 50); select pg_temp.eq('credit limits and the margin floor can still be saved', (select count(*) from public.admin_figures_read() r where r.key in ('credit_limit', 'margin_floor'))::int, 2);
select pg_temp.be('seema', 'kinetic'); select pg_temp.eq('Kinetic has its own', (select count(*) from public.admin_figures_read())::int, 0);
select pg_temp.back();
rollback;
