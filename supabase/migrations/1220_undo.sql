-- 1220 undo: removes the One container panel's database parts. Anything saved in the new columns is lost.
drop function if exists public.set_ff_container_mnr(uuid, uuid, jsonb);
drop policy if exists "container-files read" on storage.objects;
drop policy if exists "container-files insert" on storage.objects;
drop policy if exists "container-files delete" on storage.objects;
-- the bucket is removed only when it holds no files; otherwise empty it from the Storage page first
delete from storage.buckets where id = 'container-files' and not exists (select 1 from storage.objects where bucket_id = 'container-files');
alter table public.lines drop constraint if exists lines_export_free_days_pol_chk;
alter table public.lines drop column if exists export_free_days_pol;
alter table public.ff_containers drop column if exists return_depot, drop column if exists transporter, drop column if exists damage,
  drop column if exists depot_remark, drop column if exists eir_file, drop column if exists photos;
