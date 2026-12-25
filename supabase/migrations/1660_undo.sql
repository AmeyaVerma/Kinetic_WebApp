-- Undo 1660: the server stops reading drafts and filling containers from one document. Containers already added stay (each write is in
-- bl_sync_log with containers before and after).
update public.bl_auto_config set value = 'off' where key = 'one_doc_fill';
create or replace function public.bl_auto_pending() returns int
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.bl_auto_files_todo((select value::int from public.bl_auto_config where key = 'reader_version'), 50))::int
       + (select count(*) from public.bl_auto_bookings_todo(100))::int
$$;
revoke all on function public.bl_auto_pending() from public, anon, authenticated;
drop function if exists public.bl_auto_one_doc_todo(int);
drop table if exists public.bl_auto_one_doc;
delete from public.bl_auto_config where key = 'one_doc_fill';
create or replace view public.bl_auto_latest_files with (security_invoker = true) as
  select distinct on (d.ff_shipment_id, d.slot) d.id doc_file_id, d.ff_shipment_id, d.slot, d.storage_path, d.content_type, d.file_name, s.tenant_id
  from public.ff_doc_files d
  join public.ff_shipments s on s.id = d.ff_shipment_id
  where d.slot in ('HBL', 'MBL', 'SI') and d.deleted_at is null and d.status <> 'Superseded'
    and s.deleted_at is null and not coalesce(s.lc_closed, false) and public.is_rks_tenant(s.tenant_id)
  order by d.ff_shipment_id, d.slot, d.version desc;
revoke all on public.bl_auto_latest_files from public, anon, authenticated;
grant select on public.bl_auto_latest_files to service_role;
delete from public.bl_auto_reads where slot in ('HBL_DRAFT', 'MBL_DRAFT');
alter table public.bl_auto_reads drop constraint if exists bl_auto_reads_slot_check;
alter table public.bl_auto_reads add constraint bl_auto_reads_slot_check check (slot in ('HBL', 'MBL', 'SI'));
