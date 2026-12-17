-- Proof for 1278 (rolled back): as the staff member with the Invoices view tick, print_identity() returns the bank and terms
-- after 1278 and empty before. Run inside begin ... rollback.
begin;
select set_config('request.jwt.claims', json_build_object('sub','<staff user id>','role','authenticated')::text, true);
set local role authenticated;
select bank_name is not null as bank_before, coalesce(array_length(invoice_terms,1),0) as terms_before from public.print_identity();
reset role;
\i 1278_invoice_viewers_see_bank_and_terms.sql
select set_config('request.jwt.claims', json_build_object('sub','<staff user id>','role','authenticated')::text, true);
set local role authenticated;
select bank_name is not null as bank_after, coalesce(array_length(invoice_terms,1),0) as terms_after from public.print_identity();
rollback;
