-- 2191 (optional, only if Ameya says to clear the old alerts): removes RKS bell alerts that 2190 stops making.
-- Page errors stay in client_errors (Users & Roles > Errors) and paid invoices on Accounts, so nothing is lost there.
-- As of 20 Dec 2026: 720 page errors, 160 "Payment marked paid", and 60 repeated BL check alerts (the newest per person,
-- booking and title is kept, with times set to how many it stood for). Only unread RKS rows are touched.
begin;
with g as (
  select id, row_number() over w as rn, count(*) over (partition by user_id, title, coalesce(link, '')) as n
    from public.notifications
   where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and type = 'bl_check' and read_at is null
  window w as (partition by user_id, title, coalesce(link, '') order by created_at desc)
), keep as (update public.notifications n set times = g.n from g where n.id = g.id and g.rn = 1 and g.n > 1 returning n.id)
delete from public.notifications n using g where n.id = g.id and g.rn > 1;

delete from public.notifications
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and read_at is null and type in ('page_error', 'payment_paid');
commit;
