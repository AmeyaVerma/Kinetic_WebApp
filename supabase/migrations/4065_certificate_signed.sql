-- 4065 (kr/117, siddharth, 30 Dec 2026: "make sure kinetic and RKS have signed and stamped on them for their respective companies"; only BLs and freight certificates).
-- A freight certificate that was just issued gets the signature and stamp of its own company. The picture never goes to a browser: the function sign-document puts it on the
-- file that was issued, asked by the person who issued it (cert_sign_start), and writes down when and by whom (_cert_sign_keep). RKS and Kinetic, freight forwarding and NVOCC.
-- Certificates issued before stay as they are. After 4062. Undo: 4065_undo.sql. Run before the function sign-document and the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4065) then raise exception '4065 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4062) then raise exception 'Run 4062 first. Nothing was changed.'; end if;
end $g$;

create table public.cert_signed (
  path text primary key, tenant_id uuid not null references public.tenants(id), bucket text not null, number text, signed_by uuid, signed_at timestamptz not null default now(),
  sha256_in text not null check (sha256_in ~ '^[0-9a-f]{64}$'), sha256_out text not null check (sha256_out ~ '^[0-9a-f]{64}$'));
alter table public.cert_signed enable row level security;
revoke all on public.cert_signed from public, anon, authenticated;
grant select, insert on public.cert_signed to service_role;

-- the latest issued certificate at that place, issued by the caller; refused for anything else
create function public._cert_sign_facts(p_path text) returns table (tenant uuid, bucket text, number text, by_user uuid, ff uuid, booking uuid) language sql stable security definer set search_path = '' as $f$
  select d.tenant_id, 'ff-doc-files', d.doc_number, d.uploaded_by, d.ff_shipment_id, null::uuid from public.ff_doc_files d
   where d.storage_path = p_path and d.slot = 'FREIGHT_CERT' and d.kind = 'issued' and d.status = 'Issued' and d.deleted_at is null
  union all
  select b.tenant_id, 'generated-documents', v.snapshot ->> 'number', v.generated_by, null::uuid, v.booking_id from public.document_versions v join public.bookings b on b.id = v.booking_id
   where v.storage_path = p_path and v.doc_type = 'freight_cert' and not exists (select 1 from public.document_versions n where n.booking_id = v.booking_id and n.doc_type = 'freight_cert' and n.version > v.version) $f$;

create function public.cert_sign_start(p_path text) returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare f record;
begin
  select * into f from public._cert_sign_facts(p_path);
  if not found or f.tenant is distinct from public.auth_tenant_id() or public._portal_fenced() or auth.uid() is null
     or not exists (select 1 from public.tenants t where t.id = f.tenant and t.company_kind in ('rks', 'kinetic')) then raise exception 'That freight certificate does not exist.' using errcode = 'no_data_found'; end if;
  if f.by_user is distinct from auth.uid() then raise exception 'The signature goes on for the person who issued the certificate.' using errcode = 'insufficient_privilege'; end if;
  if f.ff is not null then
    if not public.acc_gate('rb.documents.issue.use', false) then raise exception 'You do not have access to issue documents.' using errcode = 'insufficient_privilege'; end if;
  else perform public._kl_cert_booking(f.booking); end if;
  return jsonb_build_object('state', case when exists (select 1 from public.cert_signed s where s.path = p_path) then 'on' else 'missing' end, 'tenant', f.tenant, 'bucket', f.bucket);
end $f$;

create function public._cert_sign_keep(p_path text, p_user uuid, p_in text, p_out text) returns text language plpgsql security definer set search_path = '' as $f$
declare f record;
begin
  select * into f from public._cert_sign_facts(p_path);
  if not found or f.by_user is distinct from p_user then raise exception 'The certificate was changed meanwhile, so it was not signed.' using errcode = 'restrict_violation'; end if;
  insert into public.cert_signed (path, tenant_id, bucket, number, signed_by, sha256_in, sha256_out) values (p_path, f.tenant, f.bucket, f.number, p_user, p_in, p_out) on conflict (path) do nothing;
  if not found then return 'on'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_tenant_id, new_data)
  values (f.tenant, 'cert_signed', coalesce(f.ff, f.booking), 'INSERT', p_user, f.tenant, jsonb_build_object('number', f.number, 'sha256_in', p_in, 'sha256_out', p_out));
  return 'kept';
end $f$;
revoke all on function public._cert_sign_facts(text), public.cert_sign_start(text), public._cert_sign_keep(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.cert_sign_start(text) to authenticated;
grant execute on function public._cert_sign_keep(text, uuid, text, text) to service_role;

insert into public._functions_before (migration, signature, body) values (4065, '(done)', 'select 1');
notify pgrst, 'reload schema';
