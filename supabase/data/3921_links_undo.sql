-- Undo of 3921_links: the four tariffs go back to no customer and their old names, and the four customers added for them are removed.
-- Run 3921_undo.sql FIRST (the 3921 rule refuses taking a customer off). Stops if any of the four customers is already on a job order or an invoice.
set local lock_timeout = '5s';
do $u$
declare ids uuid[] := array(select id from public.cfs_customers where zoho_id like 'ERP-3921-%');
begin
  if exists (select 1 from public._functions_before where migration = 3921 and signature = '(done)') then raise exception 'Run 3921_undo.sql first. Nothing was changed.'; end if;
  if exists (select 1 from public.cfs_job_orders where customer_id = any (ids)) or exists (select 1 from public.cfs_invoices where customer_id = any (ids)) then
    raise exception 'One of the four customers is already used. Nothing was changed.'; end if;
  update public.cfs_tariffs set customer_id = null,
         customer_name = case id when '6dc62fcb-5e69-44e9-ae45-0e6081c23038' then 'Movement Hub Logistics' when 'c4dc97ef-00fa-4453-a485-0f23ef71e4e4' then 'BLR Logistics' when '4a920a58-0509-4e40-893e-5f5889180688' then 'Vardhaman Shipping' else customer_name end
   where customer_id = any (ids);
  update public.cfs_tariffs set name = customer_name || ' · ' || partner_code where id in ('6dc62fcb-5e69-44e9-ae45-0e6081c23038', 'c4dc97ef-00fa-4453-a485-0f23ef71e4e4', '4a920a58-0509-4e40-893e-5f5889180688');
  delete from public.cfs_customers where id = any (ids);
end $u$;
