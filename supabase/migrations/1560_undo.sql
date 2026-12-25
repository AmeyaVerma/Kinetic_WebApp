-- Undo 1560: drops the enquiries and party_sales_profile tables and the enquiry trigger function. Every enquiry and capacity typed is lost.
begin;
drop table if exists public.enquiries;
drop function if exists public.enquiries_before_write();
drop table if exists public.party_sales_profile;
commit;
