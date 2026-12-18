-- Renumbered 1280 on 17 Dec: 1276-1279 were also used by other sessions (booking customer, 20ft dry, invoice viewers, step files). This file was APPLIED LIVE on 17 Dec as "1276";
-- its saved copy in the database is public._kr7_items_before (the undo uses that name).
-- 1276 proof: run in one go; it ends with ROLLBACK_RESULT so nothing is kept. Kinetic Admin test login; two TEST Zoho items for Kinetic, all rolled back.
do $proof$
declare res text[] := '{}'; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_f uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';
  b_kin text; a_kin text; r text; r2 text; b_md5 text; a_md5 text; b_n int; a_n int; b_audit int; a_audit int; v_rks_item uuid; v_rks_code text; j jsonb;
begin
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example';
update public.profiles set active_tenant_id = v_k where id in (select uid from _who);
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare v text; o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; v := 'allowed: ' || coalesce(o, ''); exception when others then v := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
select count(*), md5(string_agg(id::text || coalesce(item_code, '') || name || coalesce(sac_hsn, '') || gst_rate::text || active::text || updated_at::text, '|' order by id)) into b_n, b_md5 from public.invoice_items;
select count(*) into b_audit from public.audit_log where table_name = 'invoice_items';
select id, item_code into v_rks_item, v_rks_code from public.invoice_items where item_code is not null order by item_code desc limit 1;
b_kin := pg_temp.try_as('K_ADMIN', $q$select count(*)::text from public.invoice_items$q$);
execute $mg0$create table if not exists public._kr7_items_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('save_invoice', 'zoho_ingest_items')$mg0$;
execute $mg1$revoke all on public._kr7_items_before from anon, authenticated$mg1$;
execute $mg2$alter table public.invoice_items add column if not exists tenant_id uuid references public.tenants (id)$mg2$;
execute $mg3$alter table public.invoice_items disable trigger invoice_items_touch$mg3$;
execute $mg4$alter table public.invoice_items disable trigger invoice_items_audit$mg4$;
execute $mg5$update public.invoice_items set tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where tenant_id is null$mg5$;
execute $mg6$alter table public.invoice_items enable trigger invoice_items_touch$mg6$;
execute $mg7$alter table public.invoice_items enable trigger invoice_items_audit$mg7$;
execute $mg8$alter table public.invoice_items alter column tenant_id set default public.auth_tenant_id()$mg8$;
execute $mg9$alter table public.invoice_items alter column tenant_id set not null$mg9$;
execute $mg10$create index if not exists invoice_items_tenant_idx on public.invoice_items (tenant_id)$mg10$;
execute $mg11$alter table public.invoice_items drop constraint if exists invoice_items_item_code_key$mg11$;
execute $mg12$alter table public.invoice_items add constraint invoice_items_tenant_item_code_key unique (tenant_id, item_code)$mg12$;
execute $mg13$drop policy if exists "read invoice_items" on public.invoice_items$mg13$;
execute $mg14$create policy "read invoice_items" on public.invoice_items for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()))$mg14$;
execute $mg15$drop policy if exists "admin writes invoice_items" on public.invoice_items$mg15$;
execute $mg16$create policy "admin writes invoice_items" on public.invoice_items for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.invoice_items.use', (select public.is_admin()))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('master.invoice_items.use', (select public.is_admin()))))$mg16$;
execute $mg17$do $m$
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
end $m$$mg17$;
select count(*), md5(string_agg(id::text || coalesce(item_code, '') || name || coalesce(sac_hsn, '') || gst_rate::text || active::text || updated_at::text, '|' order by id)) into a_n, a_md5 from public.invoice_items where tenant_id = v_r;
select count(*) into a_audit from public.audit_log where table_name = 'invoice_items';
res := res || (case when a_n = b_n and a_md5 = b_md5 and a_audit = b_audit and not exists (select 1 from public.invoice_items where tenant_id <> v_r)
                    then 'PROOF OK: all ' || a_n || ' items are now RKS''s, each one unchanged (same fingerprint, updated_at kept, no audit rows added)' else 'PROOF FAILED: RKS items ' || b_n || '->' || a_n || ' md5 same ' || (a_md5 = b_md5) || ' audit ' || b_audit || '->' || a_audit end);
res := res || (case when public.ff_rules_tenant(v_r) and v_r = '1aca8f16-a17c-4a99-96a9-a67302d0a430' then 'PROOF OK: RKS staff read rule is now "own company and staff": every item is RKS''s, so RKS sees the same ' || a_n || ' items' else 'PROOF FAILED: RKS' end);
a_kin := pg_temp.try_as('K_ADMIN', $q$select count(*)::text from public.invoice_items$q$);
res := res || (case when b_kin = 'allowed: ' || b_n and a_kin = 'allowed: 0' then 'PROOF OK: Kinetic Admin saw RKS''s ' || b_n || ' items before; now 0 until Kinetic''s Zoho is synced' else 'PROOF FAILED: Kinetic before ' || b_kin || ' after ' || a_kin end);
j := public.zoho_ingest_items(v_k, 'kinetic', '[{"item_id":"TESTZ1276A","name":"TEST Zoho item A","sac":"996521","unit":"nos","status":"active","tax_percentage":18},{"item_id":"TESTZ1276B","name":"TEST Zoho item B","sac":"996719","unit":"cntr","status":"active","tax_percentage":5}]'::jsonb, true);
r := pg_temp.try_as('K_ADMIN', $q$select string_agg(item_code || ' ' || name || ' ' || coalesce(sac_hsn, '-') || ' ' || default_uom || ' ' || gst_rate || '% ' || case when active then 'active' else 'inactive' end, '; ' order by name) from public.invoice_items$q$);
res := res || (case when r = 'allowed: ITM-0001 TEST Zoho item A 996521 NOS 18.00% active; ITM-0002 TEST Zoho item B 996719 CNTR 5.00% active' and (j ->> 'erp_items_added') = '2'
                    then 'PROOF OK: Kinetic Zoho sync builds Kinetic''s list: ' || substr(r, 10) else 'PROOF FAILED: sync 1 ' || r || ' ' || j::text end);
j := public.zoho_ingest_items(v_k, 'kinetic', '[{"item_id":"TESTZ1276A","name":"TEST Zoho item A renamed","sac":"996521","unit":"nos","status":"active","tax_percentage":18}]'::jsonb, true);
r := pg_temp.try_as('K_ADMIN', $q$select string_agg(name || ' ' || case when active then 'active' else 'inactive' end, '; ' order by name) from public.invoice_items$q$);
res := res || (case when r = 'allowed: TEST Zoho item A renamed active; TEST Zoho item B inactive' and (j ->> 'erp_items_added') = '0' and (j ->> 'erp_items_made_inactive') = '1'
                    then 'PROOF OK: next sync: renamed in Zoho -> renamed here; gone from Zoho -> inactive (kept for old invoices)' else 'PROOF FAILED: sync 2 ' || r || ' ' || j::text end);
select count(*), md5(string_agg(id::text || coalesce(item_code, '') || name || coalesce(sac_hsn, '') || gst_rate::text || active::text || updated_at::text, '|' order by id)) into a_n, a_md5 from public.invoice_items where tenant_id = v_r;
res := res || (case when a_n = b_n and a_md5 = b_md5 and not exists (select 1 from public.invoice_items where tenant_id = v_r and zoho_item_id_kinetic is not null)
                    then 'PROOF OK: Kinetic''s syncs did not touch any RKS item' else 'PROOF FAILED: RKS items changed by the Kinetic sync' end);
r := pg_temp.try_as('K_ADMIN', format($q$with z as (update public.invoice_items set name = name || ' X' where id = %L returning 1) select count(*)::text from z$q$, v_rks_item));
r2 := pg_temp.try_as('K_ADMIN', format($q$with z as (insert into public.invoice_items (item_code, name) values (%2$L, 'TEST hand item 1276') returning tenant_id) select (tenant_id = %1$L)::text from z$q$, v_k, v_rks_code));
res := res || (case when r = 'allowed: 0' and r2 = 'allowed: true'
                    then 'PROOF OK: Kinetic Admin cannot change an RKS item (0 rows); an item added at Kinetic is Kinetic''s, and may reuse a code RKS uses (' || v_rks_code || ')' else 'PROOF FAILED: write ' || r || ' / ' || r2 end);
res := res || (case when (select prosrc from pg_proc where proname = 'save_invoice') like '%where id = (ln ->> ''item_id'')::uuid and tenant_id = v_ten;%'
                    then 'PROOF OK: an invoice line takes an item of the invoice''s own company only (function text)' else 'PROOF FAILED: save_invoice' end);
raise exception 'ROLLBACK_RESULT:%', E'\n' || array_to_string(res, E'\n');
end $proof$;
