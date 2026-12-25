-- 2433 — RKS: Sudarshan Birwedkar may link tax invoices to Zoho (Siddharth, 21 Dec: "Let him link").
-- SQL 0833 made the Zoho controls on invoices Admin-only on RKS, so no staff tick could open them.
-- 1. On RKS, acc.zoho.view and acc.zoho.use stop being Admin-only, so they can be ticked per person.
-- 2. Only Sudarshan Birwedkar gets both ticks on RKS. No other staff member gets them.
-- Kinetic and Fedrex are not changed.
update public.access_items set admin_only = false
 where company_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and key in ('acc.zoho.view', 'acc.zoho.use') and admin_only;

insert into public.access_grants (tenant_id, user_id, key, granted_by, granted_at)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430', 'be7d3715-3883-4584-82d2-323e96d64cc8', k, null, now()
  from (values ('acc.zoho.view'), ('acc.zoho.use')) v(k)
 where not exists (select 1 from public.access_grants g where g.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'
                     and g.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and g.key = v.k);
