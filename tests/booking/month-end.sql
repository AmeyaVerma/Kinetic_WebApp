-- SQL 4093 (kr/171): the month-end MD report. Kept on the 1st by the job, or made by an Admin part by part; never changed after. Rolled back.
begin;
\ir ../payments/people.sql
delete from public.md_reports;
create temp table m_ as select (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '1 month')::date m, (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '2 months')::date m2, date_trunc('month', now() at time zone 'Asia/Kolkata')::date this;
grant select on m_ to authenticated;
-- nobody but an Admin of RKS or Kinetic
select pg_temp.be('sud', 'rks'); select pg_temp.no($$select public.md_report_list()$$, 'for Admins'); select pg_temp.no($$select public.md_report_read((select m from m_))$$, 'for Admins'); select pg_temp.no($$select public.md_report_make((select m from m_), 'company')$$, 'for Admins');
select pg_temp.be('chi', 'kinetic'); select pg_temp.no($$select public.md_report_list()$$, 'for Admins');
select pg_temp.be('sid', 'fedrex'); select pg_temp.no($$select public.md_report_list()$$, 'for Admins');
select pg_temp.be('sid', 'rks'); select pg_temp.no($$select public.md_reports_month_end()$$, 'permission denied'); select pg_temp.no($$select count(*) from public.md_reports$$, 'permission denied'); select pg_temp.no($$select public._md_report_part(current_date, 'company')$$, 'permission denied');
-- the job
select pg_temp.back();
select pg_temp.eq('the job makes one for RKS and one for Kinetic', public.md_reports_month_end(), 2);
select pg_temp.eq('run again it makes none', public.md_reports_month_end(), 0);
select pg_temp.yes('nobody is left signed in after it', auth.uid() is null and coalesce(current_setting('app.auth_tenant_c', true), '') = '');
select pg_temp.be('capt', 'rks');
select pg_temp.eq('it stands in the list as made by itself', (select (r ->> 'month') || coalesce(r ->> 'by', '-') from jsonb_array_elements(public.md_report_list() -> 'rows') r), (select m || '-' from m_));
select pg_temp.eq('it holds what the pages read: RKS', public.md_report_read((select m from m_)) #> '{data,company,invoices}', public.company_figures((select (m - interval '12 months')::date from m_)) -> 'invoices');
select pg_temp.yes('every part is in', (select public.md_report_read((select m from m_)) -> 'data' ?& array['company', 'customers', 'money', 'agents', 'soa', 'rates', 'report', 'over', 'settings', 'funds']));
select pg_temp.be('seema', 'kinetic');
select pg_temp.eq('Kinetic''s holds Kinetic''s bookings', public.md_report_read((select m from m_)) #> '{data,company,bookings}', public.company_figures((select (m - interval '12 months')::date from m_)) -> 'bookings');
-- an Admin makes an older month
select pg_temp.be('sid', 'rks');
select pg_temp.no($$select public.md_report_make((select this from m_), 'company')$$, 'once the month has ended'); select pg_temp.no($$select public.md_report_make('2020-01-01', 'company')$$, 'last 12 months'); select pg_temp.no($$select public.md_report_make((select m2 from m_), 'salary')$$, 'not a part');
select pg_temp.yes('one part does not finish it', not public.md_report_make((select m2 from m_), 'company'));
select pg_temp.yes('an unfinished one is not shown', public.md_report_read((select m2 from m_)) is null and jsonb_array_length(public.md_report_list() -> 'rows') = 1);
select public.md_report_make((select m2 from m_), p) from unnest(array['customers', 'money', 'agents', 'soa', 'rates', 'report', 'over', 'settings']) p;
select pg_temp.yes('the last part finishes it', public.md_report_make((select m2 from m_), 'funds'));
select pg_temp.yes('with the name of who made it', public.md_report_read((select m2 from m_)) ->> 'by' is not null);
select pg_temp.back(); update public.md_reports set data = data || '{"company":"kept"}' where tenant_id = pg_temp.co('rks');
select pg_temp.be('sid', 'rks'); select public.md_report_make((select m from m_), 'company');
select pg_temp.eq('a finished report is never changed', public.md_report_read((select m from m_)) #>> '{data,company}', 'kept');
-- parts left over from another day start afresh
select pg_temp.back(); update public.md_reports set made_at = null, data = '{"company":{"today":"2020-01-01"},"customers":1,"money":1,"agents":1,"soa":1,"rates":1,"report":1,"over":1,"settings":1}' where tenant_id = pg_temp.co('rks') and month = (select m2 from m_);
select pg_temp.be('sid', 'rks');
select pg_temp.yes('yesterday''s parts do not finish today''s report', not public.md_report_make((select m2 from m_), 'funds'));
select pg_temp.yes('the first part starts afresh', not public.md_report_make((select m2 from m_), 'company'));
select pg_temp.back(); select pg_temp.eq('only the new part is left', (select count(*) from public.md_reports r, jsonb_object_keys(r.data) where tenant_id = pg_temp.co('rks') and month = (select m2 from m_))::int, 1);
rollback;
