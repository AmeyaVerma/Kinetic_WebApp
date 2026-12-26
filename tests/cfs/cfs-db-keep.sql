-- one paper, one branch and one depot, so the undo can show that it keeps them
select set_config('t.admin', '1', false);
insert into public.cfs_vendors (tenant_id, zoho_id, name) values (public.auth_tenant_id(), 'V9', 'Sample Vendor');
insert into public.cfs_bills (tenant_id, bill_no, vendor_name) values (public.auth_tenant_id(), 'B9', 'Sample Vendor');
insert into public.cfs_bill_files (tenant_id, bill_id, file_name, storage_path) select tenant_id, id, 'a.pdf', 'x/bills/a.pdf' from public.cfs_bills;
insert into public.cfs_party_branches (tenant_id, owner_table, owner_id, name) select tenant_id, 'cfs_vendors', id, 'Branch' from public.cfs_vendors;
insert into public.cfs_job_orders (tenant_id, partner_code) values (public.auth_tenant_id(), 'MSWC');
insert into public.cfs_containers (tenant_id, job_order_id, container_no) select tenant_id, id, 'ABCD1234567' from public.cfs_job_orders;
update public.cfs_containers set empty_depot = 'Sample Depot';
