-- Renumbered 1280 on 17 Dec: 1276-1279 were also used by other sessions (booking customer, 20ft dry, invoice viewers, step files). This file was APPLIED LIVE on 17 Dec as "1276";
-- its saved copy in the database is public._kr7_items_before (the undo uses that name).
-- 1276 (KR7, Ameya 17 Dec: "kinetic will take its list from its own zoho"): the Invoice Items master is kept per company.
--   1. invoice_items gets tenant_id. All 449 items there today came from RKS's workbook, so they become RKS's.
--      (No item was used by both companies; no Kinetic or Fedrex invoice line uses one.) New rows default to the open company.
--   2. Item codes are unique per company (was: across all companies).
--   3. Each company reads and writes only its own items (row rules).
--   4. save_invoice accepts an item of the invoice's own company only.
--   5. zoho_ingest_items: for every company but RKS, a Zoho sync now BUILDS the company's item list from its own Zoho:
--      new Zoho items are added, linked items take Zoho's name, SAC and unit, items gone from Zoho (full sync) are made inactive.
--      RKS is unchanged: its items stay as they are and are only linked to Zoho, as before. The fill step is kept to the
--      syncing company's own items.
-- RKS: same 449 items, same rules (its staff read them, Admin / ticked staff write them). Fedrex: sees no items now (it had
-- used none). Kinetic: an empty list until its Zoho is connected and synced.
-- The zoho-invoice edge function must be deployed with the matching change before Kinetic's Zoho is connected.
-- Undo: 1276_undo.sql.

-- the copy for the undo (a name no other migration uses)
create table if not exists public._kr7_items_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('save_invoice', 'zoho_ingest_items');
revoke all on public._kr7_items_before from anon, authenticated;

-- 1. the company column; the backfill does not touch updated_at or write 449 audit rows
alter table public.invoice_items add column if not exists tenant_id uuid references public.tenants (id);
alter table public.invoice_items disable trigger invoice_items_touch;
alter table public.invoice_items disable trigger invoice_items_audit;
update public.invoice_items set tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where tenant_id is null;
alter table public.invoice_items enable trigger invoice_items_touch;
alter table public.invoice_items enable trigger invoice_items_audit;
alter table public.invoice_items alter column tenant_id set default public.auth_tenant_id();
alter table public.invoice_items alter column tenant_id set not null;
create index if not exists invoice_items_tenant_idx on public.invoice_items (tenant_id);

-- 2. item codes unique per company
alter table public.invoice_items drop constraint if exists invoice_items_item_code_key;
alter table public.invoice_items add constraint invoice_items_tenant_item_code_key unique (tenant_id, item_code);

-- 3. each company its own rows
drop policy if exists "read invoice_items" on public.invoice_items;
create policy "read invoice_items" on public.invoice_items for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
drop policy if exists "admin writes invoice_items" on public.invoice_items;
create policy "admin writes invoice_items" on public.invoice_items for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.invoice_items.use', (select public.is_admin()))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.invoice_items.use', (select public.is_admin()))));

-- 4 and 5. function changes, each text replaced exactly once or nothing changes
do $m$
declare c record; v_new text; f text;
begin
  if (select count(*) from public._kr7_items_before) <> 2 then raise exception '1276: expected 2 functions.'; end if;
  for f in select name from public._kr7_items_before loop
    select def into v_new from public._kr7_items_before where name = f;
    for c in select * from (values
        ('save_invoice', 'select * into it from public.invoice_items where id = (ln ->> ''item_id'')::uuid;',
                         'select * into it from public.invoice_items where id = (ln ->> ''item_id'')::uuid and tenant_id = v_ten;  -- 1276: own company''s items only'),
        ('zoho_ingest_items', 'n_fill int := 0;', 'n_fill int := 0; n_add int := 0; n_off int := 0; v_base int;'),
        ('zoho_ingest_items', 'from public.zoho_items z where z.tenant_id = $1 and z.zoho_item_id = i.%I',
                              'from public.zoho_items z where z.tenant_id = $1 and i.tenant_id = $1 and z.zoho_item_id = i.%I'),
        ('zoho_ingest_items', 'return jsonb_build_object(''items'', n, ''erp_items_filled'', n_fill);',
$new$-- 1276: every company but RKS takes its Invoice Items list from its own Zoho
  if lower(p_company) <> 'rks' then
    update public.invoice_items i
       set name = z.name,
           sac_hsn = coalesce(nullif(trim(z.sac), ''), i.sac_hsn),
           default_uom = coalesce(nullif(upper(trim(z.unit)), ''), i.default_uom),
           active = coalesce(lower(z.status), 'active') = 'active'
      from public.zoho_items z
     where z.tenant_id = p_tenant and i.tenant_id = p_tenant and i.zoho_item_id_kinetic = z.zoho_item_id
       and (i.name, coalesce(i.sac_hsn, ''), coalesce(i.default_uom, ''), i.active) is distinct from
           (z.name, coalesce(nullif(trim(z.sac), ''), i.sac_hsn, ''), coalesce(nullif(upper(trim(z.unit)), ''), i.default_uom, ''), coalesce(lower(z.status), 'active') = 'active');
    select coalesce(max(substring(item_code from '^ITM-(\d+)$')::int), 0) into v_base from public.invoice_items where tenant_id = p_tenant;
    insert into public.invoice_items (tenant_id, item_code, name, sac_hsn, default_uom, gst_rate, zoho_gst_percent, applies_to, item_group, zoho_item_id_kinetic, active, review_notes)
    select p_tenant, 'ITM-' || lpad((v_base + row_number() over (order by z.name, z.zoho_item_id))::text, 4, '0'), z.name, nullif(trim(z.sac), ''), coalesce(nullif(upper(trim(z.unit)), ''), 'NOS'),
           coalesce(g.pct, 18), g.pct, 'Sales and Purchase', 'From Zoho', z.zoho_item_id,
           coalesce(lower(z.status), 'active') = 'active', 'Added from this company''s Zoho on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon YYYY') || '.'
      from public.zoho_items z
      left join lateral (select nullif(e ->> 'tax_percentage', '')::numeric as pct from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e
                          where e ->> 'item_id' = z.zoho_item_id limit 1) g on true
     where z.tenant_id = p_tenant
       and coalesce(trim(z.name), '') <> ''
       and not exists (select 1 from public.invoice_items i where i.tenant_id = p_tenant and i.zoho_item_id_kinetic = z.zoho_item_id);
    get diagnostics n_add = row_count;
    if p_full then
      update public.invoice_items set active = false
       where tenant_id = p_tenant and active and zoho_item_id_kinetic is not null and not (zoho_item_id_kinetic = any(v_ids));
      get diagnostics n_off = row_count;
    end if;
  end if;
  return jsonb_build_object('items', n, 'erp_items_filled', n_fill, 'erp_items_added', n_add, 'erp_items_made_inactive', n_off);$new$)
      ) as t(fn, old_text, new_text) where t.fn = f
    loop
      if (length(v_new) - length(replace(v_new, c.old_text, ''))) / length(c.old_text) <> 1 then
        raise exception '1276: % does not contain the expected text exactly once; nothing changed.', c.fn;
      end if;
      v_new := replace(v_new, c.old_text, c.new_text);
    end loop;
    execute v_new;
  end loop;
end $m$;
