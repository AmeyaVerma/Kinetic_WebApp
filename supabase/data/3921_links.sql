-- 3921_links (Ameya, 31 Dec 2026: "For each one, add a customer", names in capitals). After 3921. Run as one transaction.
-- The four Fedrex MSWC tariffs imported on 10 Dec without a customer each get a new customer of their own, added in the ERP (no Zoho contact; zoho_id ERP-3921-n, like other customers added in the ERP).
-- The three plain tariffs take the customer's name in capitals; the Imagine Marketing one keeps its label so it still reads as Vardhaman's special rate.
-- Stops and changes nothing if any of the four was linked meanwhile or a customer of that name already exists. Undo: 3921_links_undo.sql.
set local lock_timeout = '5s';
do $l$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; r record; c uuid; n int := 0;
begin
  if not exists (select 1 from public._functions_before where migration = 3921 and signature = '(done)') then raise exception 'Run 3921 first. Nothing was changed.'; end if;
  for r in select * from (values
      (1, '6dc62fcb-5e69-44e9-ae45-0e6081c23038'::uuid, 'Movement Hub Logistics', 'MOVEMENT HUB LOGISTICS', true),
      (2, 'c4dc97ef-00fa-4453-a485-0f23ef71e4e4'::uuid, 'BLR Logistics', 'BLR LOGISTICS', true),
      (3, '4a920a58-0509-4e40-893e-5f5889180688'::uuid, 'Vardhaman Shipping', 'VARDHAMAN SHIPPING', true),
      (4, 'fb15c0e3-0cf3-4c55-857c-d33fb8ad8ff0'::uuid, 'Vardhaman Shipping: Imagine Marketing special', 'IMAGINE MARKETING', false)) v(k, tariff, was, cust, rename) order by k loop
    if not exists (select 1 from public.cfs_tariffs where id = r.tariff and tenant_id = t and customer_name = r.was and customer_id is null and standard_for is null) then
      raise exception 'The tariff % is not as it was on 31 Dec (linked or renamed meanwhile). Nothing was changed.', r.was; end if;
    if exists (select 1 from public.cfs_customers where tenant_id = t and upper(btrim(name)) = r.cust) then
      raise exception 'A customer named % exists already. Nothing was changed: link it from the Tariffs page instead.', r.cust; end if;
    insert into public.cfs_customers (tenant_id, zoho_id, name, added_by_name, added_at, notes)
      values (t, 'ERP-3921-' || r.k, r.cust, '3921 (Ameya, 31 Dec)', now(), 'Added for the ' || r.was || ' MSWC tariff (quotation import of 10 Dec)') returning id into c;
    update public.cfs_tariffs set customer_id = c,
           customer_name = case when r.rename then r.cust else customer_name end,
           name = case when r.rename then r.cust || ' · ' || partner_code else name end
     where id = r.tariff;
    n := n + 1;
  end loop;
  if n <> 4 then raise exception 'Only % of 4 linked. Nothing was changed.', n; end if;
end $l$;
-- check: the four, with their customers
select t.customer_name tariff, c.name customer, c.zoho_id from public.cfs_tariffs t join public.cfs_customers c on c.id = t.customer_id where c.zoho_id like 'ERP-3921-%' order by c.zoho_id;
