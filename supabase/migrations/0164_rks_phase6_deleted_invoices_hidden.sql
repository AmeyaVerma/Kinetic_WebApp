-- Completes 0163 ("hides deleted invoices from every list"): the old "write invoices" / "write invoice_lines" policies were FOR ALL,
-- which also let staff read a deleted row. Reads now come only from the read policies (which hide deleted rows); the write policies cover writes only.
drop policy if exists "write invoices" on public.invoices;
create policy "write invoices insert" on public.invoices for insert with check (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_accounts()));
create policy "write invoices update" on public.invoices for update using (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_accounts()) and deleted_at is null)
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_accounts()));
create policy "write invoices delete" on public.invoices for delete using (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_accounts()) and deleted_at is null);

drop policy if exists "write invoice_lines" on public.invoice_lines;
create policy "write invoice_lines insert" on public.invoice_lines for insert with check ((select public.can_write_accounts()) and exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id())));
create policy "write invoice_lines update" on public.invoice_lines for update using ((select public.can_write_accounts()) and exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id()) and i.deleted_at is null))
  with check ((select public.can_write_accounts()) and exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id())));
create policy "write invoice_lines delete" on public.invoice_lines for delete using ((select public.can_write_accounts()) and exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id()) and i.deleted_at is null));
