delete from public.access_grants where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and key in ('acc.zoho.view', 'acc.zoho.use');
update public.access_items set admin_only = true where company_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and key in ('acc.zoho.view', 'acc.zoho.use');
