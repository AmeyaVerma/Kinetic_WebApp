-- 4097 (kr/177, January change 44). RKS and Kinetic, freight forwarding and NVOCC.
-- A freight certificate issued from now on cannot be opened, downloaded or shown in the customer's portal until the company's sign and stamp are on it (cert_signed, 4065).
-- Its number stays its own: the person who issued it has it signed again, or a re-issue takes its place. Certificates issued before this has run stay as they are.
-- After 4096. Undo: 4097_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4097) then raise exception '4097 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4096) then raise exception 'Run 4096 first. Nothing was changed.'; end if;
end $g$;
-- kept_at of this row is the moment from which a certificate has to be signed
insert into public._functions_before (migration, signature, body) values (4097, '(done)', 'select 1');

create index if not exists ff_doc_files_issued_path on public.ff_doc_files (storage_path) where kind = 'issued';
create index if not exists document_versions_cert_path on public.document_versions (storage_path) where doc_type = 'freight_cert';

create function public.cert_locked(p_path text) returns boolean language sql stable security definer set search_path = '' as $f$
  select not exists (select 1 from public.cert_signed s where s.path = p_path)
     and (exists (select 1 from public.ff_doc_files d join public.tenants t on t.id = d.tenant_id where d.storage_path = p_path and d.kind = 'issued' and d.slot = 'FREIGHT_CERT' and t.company_kind in ('rks', 'kinetic')
            and d.uploaded_at >= (select b.kept_at from public._functions_before b where b.migration = 4097 and b.signature = '(done)'))
       or exists (select 1 from public.document_versions v where v.storage_path = p_path and v.doc_type = 'freight_cert'
            and v.generated_at >= (select b.kept_at from public._functions_before b where b.migration = 4097 and b.signature = '(done)'))) $f$;
revoke all on function public.cert_locked(text) from public, anon, authenticated;
grant execute on function public.cert_locked(text) to authenticated; -- the rule below asks it as the person

create policy "certificate waits for its signature" on storage.objects as restrictive for select to authenticated using (
  case when bucket_id = 'ff-doc-files' and name like '%/FREIGHT_CERT/%' or bucket_id = 'generated-documents' and name like '%/freight_cert/%' then not public.cert_locked(name) else true end);

-- the locked ones of a booking, for the page: whether the reader issued it, and who did
create function public.cert_locked_list(p_ff uuid, p_booking uuid) returns table (path text, mine boolean, by_name text) language sql stable security definer set search_path = '' as $f$
  select d.storage_path, d.uploaded_by is not distinct from auth.uid(), d.uploaded_by_name from public.ff_doc_files d
   where d.ff_shipment_id = p_ff and d.tenant_id = public.auth_tenant_id() and d.slot = 'FREIGHT_CERT' and d.kind = 'issued' and public.can_read_ff() and not public._portal_fenced() and public.cert_locked(d.storage_path)
  union all
  select v.storage_path, v.generated_by is not distinct from auth.uid(), (select p.name from public.profiles p where p.id = v.generated_by) from public.document_versions v join public.bookings b on b.id = v.booking_id
   where p_ff is null and v.booking_id = p_booking and b.tenant_id = public.auth_tenant_id() and v.doc_type = 'freight_cert' and public.can_read_nvocc() and not public._portal_fenced() and public.cert_locked(v.storage_path) $f$;
revoke all on function public.cert_locked_list(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cert_locked_list(uuid, uuid) to authenticated;

-- the portal: refused on the row itself, whoever writes it
create function public.tg_cert_portal_signed() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if public.cert_locked(new.storage_path) then raise exception 'Our sign and stamp are not on this freight certificate yet, so the customer cannot be shown it. Press Sign again first.' using errcode = 'restrict_violation'; end if;
  return new;
end $f$;
revoke all on function public.tg_cert_portal_signed() from public, anon, authenticated;
create trigger ad_cert_portal_signed before update of visible_to_portal on public.ff_doc_files for each row when (new.visible_to_portal and new.slot = 'FREIGHT_CERT' and new.kind = 'issued') execute function public.tg_cert_portal_signed();
notify pgrst, 'reload schema';
