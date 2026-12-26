-- 3316 (audit F136). An issued RKS tax invoice, credit note or debit note keeps its PDF: saved once, then that file is what everyone opens. A copy is never changed or
-- deleted. When a customer PO number is added later a new copy is made from the figures and details saved with the first one, with the PO on it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('issued-invoices', 'issued-invoices', false, 10485760, array['application/pdf']) on conflict (id) do nothing;

create table if not exists public.issued_invoice_copies (
  invoice_id uuid primary key references public.invoices(id), tenant_id uuid not null, path text, old_paths text[] not null default '{}', snap jsonb not null,
  saved_at timestamptz not null default now(), saved_by uuid, saved_by_name text);
alter table public.issued_invoice_copies enable row level security;
revoke all on public.issued_invoice_copies from public, anon, authenticated;
grant select on public.issued_invoice_copies to authenticated;
create index if not exists issued_invoice_copies_tenant on public.issued_invoice_copies (tenant_id);
drop policy if exists "read issued copies" on public.issued_invoice_copies;
create policy "read issued copies" on public.issued_invoice_copies for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()) and (select public.can_read_invoices()));

-- who may keep a copy: the people who can make the tax invoice
create or replace function public._issued_copy_may_save(p_name text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.invoices i left join public.issued_invoice_copies c on c.invoice_id = i.id
    where i.tenant_id = public.auth_tenant_id() and split_part(p_name, '/', 1) = i.tenant_id::text and split_part(p_name, '/', 2) = i.id::text
      and i.type = 'AR' and i.made_in_erp and i.locked_at is not null and i.deleted_at is null and c.path is null and public.is_rks_tenant(i.tenant_id)
      and (public.is_admin() or public.can('acc.invoice.tax_invoice.use'))) $$;
revoke all on function public._issued_copy_may_save(text) from public, anon;
grant execute on function public._issued_copy_may_save(text) to authenticated;
drop policy if exists "issued invoices save" on storage.objects;
create policy "issued invoices save" on storage.objects for insert to authenticated with check (bucket_id = 'issued-invoices' and public._issued_copy_may_save(name));
drop policy if exists "issued invoices read" on storage.objects;
create policy "issued invoices read" on storage.objects for select to authenticated
  using (bucket_id = 'issued-invoices' and (storage.foldername(name))[1] = ((select public.auth_tenant_id()))::text and (select public.is_staff()) and (select public.can_read_invoices()));

create or replace function public.issued_invoice_keep(p_invoice uuid, p_path text, p_snap jsonb) returns text language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); c public.issued_invoice_copies%rowtype; v_me text;
begin
  perform 1 from public.invoices where id = p_invoice and tenant_id = v_t for update;
  select * into c from public.issued_invoice_copies where invoice_id = p_invoice and tenant_id = v_t;
  if c.path is not null then return c.path; end if; -- somebody else saved it first: that one stands
  if not public._issued_copy_may_save(p_path) or split_part(p_path, '/', 2) <> p_invoice::text then raise exception 'This invoice cannot keep a copy.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'issued-invoices' and o.name = p_path) then raise exception 'The file did not arrive.' using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p_snap) is distinct from 'object' or length(p_snap::text) > 200000 then raise exception 'The copy is not complete.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.issued_invoice_copies (invoice_id, tenant_id, path, snap, saved_by, saved_by_name) values (p_invoice, v_t, p_path, p_snap, auth.uid(), coalesce(v_me, 'Staff'))
  on conflict (invoice_id) do update set path = excluded.path, saved_at = now(), saved_by = excluded.saved_by, saved_by_name = excluded.saved_by_name; -- the first snap stays
  return p_path;
end $$;
revoke all on function public.issued_invoice_keep(uuid, text, jsonb) from public, anon;
grant execute on function public.issued_invoice_keep(uuid, text, jsonb) to authenticated;

create or replace function public.tg_issued_copy_po() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.customer_po_number is distinct from old.customer_po_number and new.locked_at is not null then
    update public.issued_invoice_copies set old_paths = old_paths || path, path = null where invoice_id = new.id and path is not null;
  end if;
  return null;
end $$;
revoke all on function public.tg_issued_copy_po() from public, anon, authenticated;
drop trigger if exists zz_issued_copy_po on public.invoices;
create trigger zz_issued_copy_po after update of customer_po_number on public.invoices for each row execute function public.tg_issued_copy_po();
