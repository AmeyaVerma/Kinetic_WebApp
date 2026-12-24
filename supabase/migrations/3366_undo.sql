-- Undo of 3366_data_empty_finance_page.sql
insert into public.access_grants (tenant_id, user_id, key, granted_by) select '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'be7d3715-3883-4584-82d2-323e96d64cc8', k, '3366 undo' from (values ('fin.unmatched_bills.view'), ('fin.unmatched_bills.use')) v(k) on conflict (tenant_id, user_id, key) do nothing;
