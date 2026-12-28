-- 4019 (Siddharth, 28 Dec 2026): Kinetic's Invoice items list, from its Zoho Books item export: "delete duplicates and sync as we need to make invoices".
-- 473 items in the export: 337 go on the list; 31 duplicates and 105 office or household items (or inactive in Zoho) are loaded switched off, each with the reason, so that they can be put back.
-- 448 of the 473 are the items RKS's list was made from (same Zoho item number, zoho_item_id_source), so name, SAC, side and GST are read from RKS's rows; the other 25 and the corrections are written here.
-- The result is checked against the list he approved, by md5; anything else stops with nothing changed.
-- Each row holds its Zoho item number, so the list joins up with Zoho once Kinetic's Zoho is connected. A new mark, left_out, keeps Zoho's own sync from switching the left-out ones on again.
-- GST follows RKS's list (ocean freight 5, else 18); Zoho's own rate is kept beside it. No rates are loaded: Kinetic has no standard rates.
-- RKS and Fedrex: no row changes. Undo: 4019_undo.sql
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4019) then raise exception '4019 has already been run. Nothing was changed.'; end if;
  if (select count(*) from public.tenants t where public.kl_tenant(t.id)) <> 1 then raise exception '4019: Kinetic was not found. Nothing was changed.'; end if;
  if exists (select 1 from public.invoice_items i where public.kl_tenant(i.tenant_id)) then raise exception '4019: Kinetic already has items on its list. Nothing was changed.'; end if;
end $g$;
alter table public.invoice_items add column left_out boolean not null default false;
comment on column public.invoice_items.left_out is '4019: a duplicate or an office item; the Zoho sync does not switch it on again. Its tick on the Invoice Items page still does.';
-- every Zoho item number starts with 1630543000; only the last nine digits are written below
with extra(zid, name, sac, side) as (values
  ('003497027', 'Amendment Charges', '999799', 'Sales and Purchase'), ('004743037', 'Cancellation Charges', '996799', 'Sales and Purchase'),
  ('004743069', 'E-Token Charges', '996799', 'Sales and Purchase'), ('004743061', 'EORC', '996799', 'Sales and Purchase'),
  ('003371046', 'Handling Charges', '996719', 'Sales and Purchase'), ('004743013', 'Line Change Charges', '996799', 'Sales and Purchase'),
  ('004743045', 'On Hold Charges', '996799', 'Sales and Purchase'), ('004743021', 'PRC at KCT', '996711', 'Sales and Purchase'),
  ('004743029', 'Renomination Charges', '996799', 'Sales and Purchase'), ('004743053', 'Vessel Rollover Charges', '996799', 'Sales and Purchase'),
  ('004718036', 'WHARFAGE', '996521', 'Sales and Purchase'), ('003220572', 'BATHING SOAP', '34011190', 'Sales and Purchase'),
  ('002533201', 'CASH MEMO', '4820', 'Sales and Purchase'), ('003582071', 'DELL 7400 MOTHERBOARD', '84733020', 'Sales and Purchase'),
  ('002533223', 'DOUBLE CASH REGISTERED 2 QR', '4820', 'Sales and Purchase'), ('002519567', 'DURO AVALON', '94016100', 'Sales and Purchase'),
  ('003220524', 'FLOOR CLEANER', '34029099', 'Sales and Purchase'), ('003611063', 'Honest Home Face Tissue', '48030090', 'Sales and Purchase'),
  ('000307077', 'LABOUR CHARGES', null, 'Purchase'), ('001754001', 'MUC CHARGES', '996519', 'Purchase'),
  ('002523019', 'PAPER BOX', '4819', 'Sales and Purchase'), ('002523030', 'PET JAR - 3926', '3926', 'Sales and Purchase'),
  ('002533188', 'ROLEX U CLIP', '8305', 'Sales and Purchase'), ('001477277', 'Seal Charges', '848490', 'Sales'),
  ('002472016', 'Tumblers', '3923', 'Sales and Purchase')
), dup(zid, keep) as (values
  ('000646090', '002519182'), ('002832037', '003497027'), ('001813001', '002400001'), ('003358007', '003472911'), ('001851001', '002043001'),
  ('001318026', '003478192'), ('002779295', '002763147'), ('000038884', '000488206'), ('001754138', '003371046'), ('000925567', '000902501'),
  ('001524098', '002551375'), ('003156001', '003061283'), ('003715096', '001477288'), ('000307077', '000029141'), ('001524109', '000741039'),
  ('002726333', '000741039'), ('001477266', '001412058'), ('001754001', '001412058'), ('001524063', '001412058'), ('002047036', '001477099'),
  ('001848012', '003478215'), ('001477277', '000038436'), ('002181276', '003478175'), ('001524076', '001578086'), ('002210017', '003308809'),
  ('001701048', '001415178'), ('001477306', '002400001'), ('002860965', '002859767'), ('001949493', '000029161'), ('001823417', '003308199'),
  ('000073079', '000029170')
), zoho_tax(zid, pct) as (values
  ('002189270', 0), ('000898088', 12), ('000073576', 12), ('000898001', 5), ('000898014', 5), ('000073567', 12),
  ('000898101', 12), ('000898032', 5), ('000898023', 5), ('000503030', 5), ('002580045', 0), ('000712036', 5),
  ('001477099', 5), ('002821584', 0), ('000712160', 5), ('003308809', 5), ('000073117', 5)
), src as (
  select right(i.zoho_item_id_source, 9) zid, regexp_replace(translate(i.name, chr(173), '-'), '\s+', ' ', 'g') name, nullif(i.sac_hsn, '000000') sac, coalesce(i.applies_to, 'Sales and Purchase') side, i.gst_rate gst, i.usage, i.active on_rks
    from public.invoice_items i where public.is_rks_tenant(i.tenant_id) and i.zoho_item_id_source is not null
  union all select zid, name, sac, side, 18, 'Logistics charge', zid not in ('003220572', '002533201', '003582071', '002533223', '002519567', '003220524', '003611063', '002523019', '002523030', '002533188', '002472016') from extra
), fated as (
  select s.*, d.keep, case when d.zid is not null then 'dup' when s.zid = '000118040' then 'inactive' when s.on_rks or s.zid = '001295003' then 'keep' else 'office' end fate -- SALE CONTAINER: Kinetic sells containers
    from src s left join dup d on d.zid = s.zid
), numbered as (
  select f.*, 'ITM-' || lpad((row_number() over (order by f.fate <> 'keep', lower(f.name) collate "C", f.zid))::text, 4, '0') code from fated f
)
insert into public.invoice_items (tenant_id, item_code, name, sac_hsn, applies_to, gst_rate, zoho_gst_percent, usage, item_group, default_uom, default_currency, default_rate, zoho_item_id_kinetic, active, left_out, review_notes)
select t.id, n.code, n.name,
       case n.zid when '001578086' then '996799' when '000902738' then '996711' else n.sac end, -- SMTP CHARGES had a goods code; EMPTY CONTAINER CHARGES had none at RKS
       case when n.zid in ('000029141', '003497027', '000029161', '000741039', '001477288', '001578086', '002763147', '002859767', '003061283', '000902501', '000029170') then 'Sales and Purchase' else n.side end, -- the removed twin was for purchase
       n.gst, case when n.fate <> 'keep' or n.zid in ('000950003', '000503043', '004075001', '004075009', '002580056', '001701151', '002229103', '000565184', '002580067', '002598457', '001701142', '002494187', '001477033', '000555029') then null else coalesce(z.pct, 18) end,
       case when n.fate in ('office', 'inactive') then null else coalesce(n.usage, 'Logistics charge') end,
       case n.fate when 'office' then 'Goods or retail item (not a logistics charge)' else 'Service / logistics charge' end,
       'NOS', 'INR', 0, '1630543000' || n.zid, n.fate = 'keep', n.fate <> 'keep',
       'Left out on 28 Dec 2026. ' || case n.fate when 'dup' then 'Same as ' || k.code || ' ' || k.name when 'inactive' then 'Switched off in Zoho' when 'office' then 'Office or household item, not a charge' end || '.'
  from public.tenants t cross join numbered n left join zoho_tax z on z.zid = n.zid left join numbered k on k.zid = n.keep
 where public.kl_tenant(t.id);
do $x$ declare r text[]; d text; h text; begin
  select md5(string_agg(concat_ws('|', item_code, zoho_item_id_kinetic, name, sac_hsn, applies_to, gst_rate, zoho_gst_percent, active, left_out, review_notes), '~' order by item_code)) into h from public.invoice_items i where public.kl_tenant(i.tenant_id);
  if h is distinct from 'db2dd8916fbc112259392316201c769f' then raise exception '4019: the list is not the approved one (%). Nothing was changed.', h; end if;
  foreach r slice 1 in array array[
    ['public.zoho_ingest_items(uuid,text,jsonb,boolean)', 'and i.tenant_id = p_tenant and i.zoho_item_id_kinetic = z.zoho_item_id
       and (i.name', 'and i.tenant_id = p_tenant and i.zoho_item_id_kinetic = z.zoho_item_id and not i.left_out -- 4019
       and (i.name']] loop
    d := pg_get_functiondef(r[1]::regprocedure);
    if (length(d) - length(replace(d, r[2], ''))) / length(r[2]) <> 1 then raise exception '4019: % has changed', r[1]; end if;
    insert into public._functions_before (migration, signature, body) values (4019, r[1], d);
    execute replace(d, r[2], r[3]);
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4019, '(done)', 'select 1');
notify pgrst, 'reload schema';
