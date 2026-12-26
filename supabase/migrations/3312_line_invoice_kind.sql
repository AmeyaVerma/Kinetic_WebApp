-- 3312 (audit F83). A line invoice uploaded with a sales invoice can carry its type (Line freight or Line local) and then stands on that Lifecycle step,
-- as the same file: the list keeps one entry, no second copy is made.
do $x$
declare d text := pg_get_functiondef('public.tg_line_invoice_purchase()'::regprocedure);
  a constant text := $a$    if new.deleted_at is null then
      insert into public.sales_purchase_docs$a$;
begin
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3312: tg_line_invoice_purchase is not as expected'; end if;
  execute replace(d, a, $b$    if new.deleted_at is null and nullif(current_setting('app.purchase_doc_adopt', true), '') is not null then -- 3312: a file already in the list gets its step
      update public.sales_purchase_docs set source_file_id = new.id, kind = case new.slot when 'LINE_FREIGHT_INV' then 'freight' else 'local' end where id = current_setting('app.purchase_doc_adopt', true)::uuid;
    elsif new.deleted_at is null then
      insert into public.sales_purchase_docs$b$);
end $x$;

create or replace function public._purchase_doc_to_step(p_doc uuid, p_kind text) returns void language plpgsql security definer set search_path to 'public' as $$
declare d public.sales_purchase_docs%rowtype; s public.ff_shipments%rowtype; v_slot text := case p_kind when 'freight' then 'LINE_FREIGHT_INV' when 'local' then 'LINE_LOCAL_INV' end; v_ver int; v_ext text;
begin
  select * into d from public.sales_purchase_docs where id = p_doc and removed_at is null for update;
  if not found then raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  if v_slot is null then raise exception 'Choose line freight or line local.' using errcode = 'restrict_violation'; end if;
  if d.kind <> 'other' or d.source_file_id is not null then raise exception 'It already has its type.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = d.ff_shipment_id and deleted_at is null;
  if not found then raise exception 'It is not on a booking, so it has no Lifecycle step.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = s.id and slot = v_slot;
  v_ext := lower(substring(coalesce(d.file_name, '') from '\.([A-Za-z0-9]{1,5})$'));
  perform set_config('app.key_change', '1', true);
  perform set_config('app.purchase_doc_adopt', d.id::text, true);
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name)
  select d.tenant_id, s.id, v_slot, v_ver, 'upload', 'Uploaded', regexp_replace(s.ref, '[^A-Za-z0-9]+', '-', 'g') || '_' || v_slot || '_v' || v_ver || coalesce('.' || v_ext, ''),
         coalesce(o.metadata ->> 'mimetype', 'application/pdf'), (o.metadata ->> 'size')::bigint, d.path, d.uploaded_by, d.uploaded_by_name
    from (select 1) one left join storage.objects o on o.bucket_id = 'ff-doc-files' and o.name = d.path;
  perform set_config('app.purchase_doc_adopt', '', true);
  perform set_config('app.key_change', '', true);
end $$;
revoke all on function public._purchase_doc_to_step(uuid, text) from public, anon, authenticated;

create or replace function public.purchase_doc_set_kind(p_doc uuid, p_kind text) returns text language plpgsql security definer set search_path to 'public' as $$
begin
  if not public._purchase_doc_may_add() then raise exception 'You cannot change purchase invoices.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.sales_purchase_docs d where d.id = p_doc and d.tenant_id = public.auth_tenant_id() and (d.uploaded_by = auth.uid() or public._purchase_doc_may_open())) then
    raise exception 'That purchase invoice does not exist.' using errcode = 'no_data_found'; end if;
  perform public._purchase_doc_to_step(p_doc, p_kind);
  return case p_kind when 'freight' then 'It is on the Line freight step now.' else 'It is on the Line local step now.' end;
end $$;
revoke all on function public.purchase_doc_set_kind(uuid, text) from public, anon;
grant execute on function public.purchase_doc_set_kind(uuid, text) to authenticated;
