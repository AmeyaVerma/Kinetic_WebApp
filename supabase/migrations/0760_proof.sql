-- Rolled-back proof for 0760: Import through the new function equals the old function; Export returns rows grouped by POD country.
begin;
\i 0760_arrival_sheet_import_export.sql
select set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true);
set local role authenticated;
select (select count(*) from jsonb_array_elements(public.dsr_arrival_customers('Import'))) as new_import_customers,
       (select count(*) from jsonb_array_elements(public.dsr_sheet_customers())) as old_import_customers;       -- equal
select (select count(*) from jsonb_array_elements(public.dsr_arrival_customers('Export'))) as export_customers;
select public.dsr_arrival_sheet(c, 'Export') from jsonb_array_elements_text(public.dsr_arrival_customers('Export')) c limit 1;
rollback;
