-- Undo 0406. Removes the close guards and the close columns. (Closed state is lost; reopen any closed job first if you want it recorded.)
do $$
declare t text;
begin
  foreach t in array array['cfs_containers', 'cfs_lots', 'cfs_noc', 'cfs_invoices', 'cfs_invoice_lines', 'cfs_bills'] loop
    execute format('drop trigger if exists cfs_closed_guard on public.%I', t);
  end loop;
end $$;
drop trigger if exists cfs_jo_a_close_guard on public.cfs_job_orders;
drop function if exists public.cfs_closed_child_guard();
drop function if exists public.cfs_jo_a_close_guard();
delete from public.cfs_access_presets where key = 'cfs.jo.close';
delete from public.access_catalogue where key = 'cfs.jo.close';
alter table public.cfs_job_orders drop column if exists closed, drop column if exists closed_at, drop column if exists closed_by, drop column if exists closed_by_name, drop column if exists reopen_reason;
