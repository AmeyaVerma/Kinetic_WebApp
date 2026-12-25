/* Siddharth, 23 Dec: "add an option to add DIT certificate/proof for a sales invoice". Files kept with a sales invoice, at any time, also after approval or on a Tax Invoice:
   they do not change the invoice, so nothing goes back for approval. Whoever may read the invoice may read them; whoever may make or edit invoices may add; the uploader or an Admin removes. */
create table public.invoice_dit_files (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), invoice_id uuid not null references public.invoices(id) on delete cascade,
  path text not null unique, file_name text not null, uploaded_by uuid not null default auth.uid(), uploaded_by_name text, created_at timestamptz not null default now(), removed_at timestamptz, removed_by uuid);
create index invoice_dit_files_invoice on public.invoice_dit_files (invoice_id);
create index invoice_dit_files_tenant on public.invoice_dit_files (tenant_id);
alter table public.invoice_dit_files enable row level security;
revoke all on public.invoice_dit_files from anon, authenticated;
grant select on public.invoice_dit_files to authenticated;
-- the inner read runs under the invoices' own row rules, so the files are never wider than the invoice
create policy "read with the invoice" on public.invoice_dit_files for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and removed_at is null and (select public.portal_kind()) is null
  and exists (select 1 from public.invoices i where i.id = invoice_id));

create or replace function public._invoice_dit_may_add() returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and (public.is_admin() or public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use'], false)) $$;
create policy "dit certificates insert" on storage.objects for insert to authenticated with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text
  and (storage.foldername(name))[2] = 'dit-certificates' and (select public._invoice_dit_may_add()));

create or replace function public.invoice_dit_add(p_invoice uuid, p_path text, p_file_name text) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_id uuid; v_me text;
begin
  if not public._invoice_dit_may_add() then raise exception 'You cannot add a DIT certificate.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.invoices where id = p_invoice and tenant_id = v_t and type = 'AR' and deleted_at is null and doc_kind is distinct from 'Credit Note') then raise exception 'That sales invoice does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(p_path, '') not like v_t::text || '/dit-certificates/' || p_invoice::text || '/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = p_path) then
    raise exception 'The file did not arrive. Upload it again.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.invoice_dit_files (tenant_id, invoice_id, path, file_name, uploaded_by, uploaded_by_name) values (v_t, p_invoice, p_path, left(coalesce(nullif(trim(p_file_name), ''), 'DIT certificate'), 200), auth.uid(), coalesce(v_me, 'Staff')) returning id into v_id;
  return v_id;
end $$;
create or replace function public.invoice_dit_remove(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from public.invoice_dit_files where id = p_id and tenant_id = public.auth_tenant_id() and removed_at is null) then raise exception 'That file is not there any more.' using errcode = 'no_data_found'; end if;
  update public.invoice_dit_files set removed_at = now(), removed_by = auth.uid() where id = p_id and (uploaded_by = auth.uid() or public.is_admin());
  if not found then raise exception 'Only the person who uploaded it or an Admin can remove it.' using errcode = 'insufficient_privilege'; end if;
end $$;
revoke all on function public._invoice_dit_may_add(), public.invoice_dit_add(uuid, text, text), public.invoice_dit_remove(uuid) from public, anon;
grant execute on function public._invoice_dit_may_add(), public.invoice_dit_add(uuid, text, text), public.invoice_dit_remove(uuid) to authenticated;

do $t$
declare sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; ch uuid := '0137b53c-1264-43df-82ca-938a564fc977'; sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; i uuid; p text; a uuid; e text; n int;
begin
  begin
    update public.profiles set active_tenant_id = t where id in (sud, ch, sid);
    select id into i from public.invoices where tenant_id = t and type = 'AR' and deleted_at is null and doc_kind = 'Tax Invoice' limit 1;
    p := t || '/dit-certificates/' || i || '/1798000000000-d.pdf';
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public._invoice_dit_may_add();
    insert into storage.objects (bucket_id, name, owner_id) values ('ff-doc-files', p, sud::text);
    a := public.invoice_dit_add(i, p, 'd.pdf');
    select count(*) into n from public.invoice_dit_files where invoice_id = i; if n <> 1 then raise exception 'D1 %', n; end if;
    select count(*) into n from storage.objects where bucket_id = 'ff-doc-files' and name = p; if n <> 1 then raise exception 'D2 cannot open'; end if;
    begin insert into public.invoice_dit_files (tenant_id, invoice_id, path, file_name) values (t, i, 'x', 'x'); e := 'allowed'; exception when others then e := sqlerrm; end; if e = 'allowed' then raise exception 'D3'; end if;
    begin perform public.invoice_dit_add(i, t || '/dit-certificates/other/x.pdf', 'x'); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'The file did not arrive%' then raise exception 'D4 %', e; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', ch, 'role', 'authenticated')::text, true);
    begin perform public.invoice_dit_remove(a); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'Only the person%' then raise exception 'D5 %', e; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', sid, 'role', 'authenticated')::text, true);
    select count(*) into n from public.invoice_dit_files where invoice_id = i; if n <> 1 then raise exception 'D6'; end if;
    perform public.invoice_dit_remove(a); select count(*) into n from public.invoice_dit_files where invoice_id = i; if n <> 0 then raise exception 'D7'; end if;
    raise exception 'TESTS_OK';
  exception when others then perform set_config('role', 'postgres', true); if sqlerrm <> 'TESTS_OK' then raise; end if; end;
end $t$;
