-- 3366 DATA (F170): "Unmatched bills" leaves Sudarshan's Finance. It reads a list of bills RKS does not keep, so it was always empty for him.
-- Admins keep it. Two boxes on the Permissions page: fin.unmatched_bills.view and fin.unmatched_bills.use, both ticked before.
delete from public.access_grants where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and key in ('fin.unmatched_bills.view', 'fin.unmatched_bills.use');
