-- A second run stops here and changes nothing; 3503_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3503 and signature = '(done)') then raise exception '3503 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* Kinetic BL maker (kbl): the backside of the BL can be replaced in Company settings. The file is kept as it was uploaded, with its fingerprint (sha256);
   a BL is only made with a file that still has that fingerprint. Empty = the owner's own page, which is part of the ERP. Issued BLs keep the page they were issued with. */
alter table public.company_settings add column if not exists kl_bl_backside_path text, add column if not exists kl_bl_backside_sha256 text;
alter table public.company_settings drop constraint if exists kl_bl_backside_both;
alter table public.company_settings add constraint kl_bl_backside_both check ((kl_bl_backside_path is null) = (kl_bl_backside_sha256 is null) and (kl_bl_backside_sha256 is null or kl_bl_backside_sha256 ~ '^[0-9a-f]{64}$'));
grant select (kl_bl_backside_path, kl_bl_backside_sha256) on public.company_settings to authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (3503, '(done)', 'select 1');
