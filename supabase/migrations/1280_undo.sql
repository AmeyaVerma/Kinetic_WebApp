-- Renumbered 1280 on 17 Dec: 1276-1279 were also used by other sessions (booking customer, 20ft dry, invoice viewers, step files). This file was APPLIED LIVE on 17 Dec as "1276";
-- its saved copy in the database is public._kr7_items_before (the undo uses that name).
-- 1276 undo: one shared Invoice Items list again.
-- Items a company other than RKS got from its own Zoho are DELETED first (they never existed in the shared list),
-- unless an invoice line or booking charge uses one: then the undo stops and changes nothing.
do $u$
declare r record;
begin
  if exists (select 1 from public.invoice_items i where i.tenant_id <> '1aca8f16-a17c-4a99-96a9-a67302d0a430'
              and (exists (select 1 from public.invoice_lines l where l.item_id = i.id) or exists (select 1 from public.booking_charges b where b.item_id = i.id))) then
    raise exception '1276 undo: an invoice or booking already uses an item of another company; nothing changed.';
  end if;
  delete from public.invoice_items where tenant_id <> '1aca8f16-a17c-4a99-96a9-a67302d0a430';
  for r in select def from public._kr7_items_before loop execute r.def; end loop;
end $u$;

drop policy if exists "read invoice_items" on public.invoice_items;
create policy "read invoice_items" on public.invoice_items for select using ((select public.is_staff()));
drop policy if exists "admin writes invoice_items" on public.invoice_items;
create policy "admin writes invoice_items" on public.invoice_items for all
  using ((select public.acc_gate('master.invoice_items.use', (select public.is_admin()))))
  with check ((select public.acc_gate('master.invoice_items.use', (select public.is_admin()))));

alter table public.invoice_items drop constraint if exists invoice_items_tenant_item_code_key;
alter table public.invoice_items add constraint invoice_items_item_code_key unique (item_code);
drop index if exists public.invoice_items_tenant_idx;
alter table public.invoice_items drop column tenant_id;
drop table public._kr7_items_before;
