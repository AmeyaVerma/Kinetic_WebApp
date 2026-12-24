/* RKS: no invoice could be sent to Zoho (Siddharth, 24 Dec). A Zoho invoice line needs a Zoho item, and every waiting invoice had lines typed by hand or picked from an ERP item with no Zoho item behind it.
   Zoho has the item for nearly all of them under a slightly different name. So: 1. the clear pairs are linked; 2. a line with no linked item finds one by its name; 3. a charge that still has none is named
   in the message. The line keeps the name typed on the invoice. Nothing is created or changed in Zoho by this file. */
create or replace function public._zoho_name_key(p text, p_short boolean default false) returns text language sql immutable set search_path to 'public' as $$
  select case when p_short then regexp_replace(k, '(CHARGE|FEE)$', '') else k end
    from (select regexp_replace(regexp_replace(replace(upper(coalesce(p, '')), '&', 'AND'), '[^A-Z0-9]', '', 'g'), 'S$', '') k) x $$;

/* the ERP items that carry a Zoho item of this name: ERP name, Zoho name */
do $x$ declare t uuid; r record; z text; n int := 0; v_code text; begin
  select tenant_id into t from public.company_settings where legal_name ~* '^rks' limit 1;
  if t is null then return; end if;
  -- (a) an ERP item whose name is the Zoho item's own name but for spacing, "&", an S or the word Charges / Fee
  for r in select i.id, (select min(q.zoho_item_id) from public.zoho_items q where q.tenant_id = t and coalesce(q.status, 'active') = 'active' and public._zoho_name_key(q.name) = public._zoho_name_key(i.name)) z1,
                  (select case when count(*) = 1 then min(q.zoho_item_id) end from public.zoho_items q where q.tenant_id = t and coalesce(q.status, 'active') = 'active' and length(public._zoho_name_key(i.name, true)) >= 3 and public._zoho_name_key(q.name, true) = public._zoho_name_key(i.name, true)) z2
             from public.invoice_items i where i.tenant_id = t and i.active and i.zoho_item_id_rks is null loop
    if coalesce(r.z1, r.z2) is not null then update public.invoice_items set zoho_item_id_rks = coalesce(r.z1, r.z2) where id = r.id; end if;
  end loop;
  -- (b) the same charge in other words
  for r in select * from (values ('ADV.MANIFEST SURCHARGES', 'ADVANCE MANIFEST SURCHARGES'), ('BL SURRENDER CHARGES', 'SURRENDER BL CHARGES'), ('CONTAINER WASHING CHARGES', 'WASHING CHARGES'),
      ('CONTAINER INSPECTION', 'CONTAINER INSPECTION & SURVEY FEE'), ('HBL MANIFESTATION FEE', 'HBL MANIFEST FEES'), ('ADDITIONAL HANDLING', 'ADDITIONAL HANDLING /TRANSPORTATION/ OTHER SERVICESadd'),
      ('ADDITIONAL HANDLING / TRANSPORTATION/ OTHER SERVICES', 'ADDITIONAL HANDLING /TRANSPORTATION/ OTHER SERVICESadd'), ('OCEAN FREIGHT (GST)', 'OCEAN FREIGHT CHARGES'), ('OCEAN FREIGHT', 'OCEAN FREIGHT CHARGES'),
      ('PORT STORAGE CHARGES', 'STORAGE IMPORT PORT')) v(erp, zoho) loop
    select min(q.zoho_item_id) into z from public.zoho_items q where q.tenant_id = t and q.name = r.zoho;
    if z is not null then update public.invoice_items set zoho_item_id_rks = z where tenant_id = t and active and zoho_item_id_rks is null and upper(trim(name)) = r.erp; end if;
  end loop;
  -- (c) charges we bill that Zoho has and the ERP's own list did not: added to the list, linked, so they can be picked too
  for r in select v.erp, q.* from (values ('EMERGENCY FUEL SURCHARGE', 'EMERGENCY FUEL SURCHARGE'), ('EXTENDED PROTECTION CHARGES', 'EXTENDED PROTECTION CHARGES'), ('HBL MANIFEST FEES', 'HBL MANIFEST FEES'),
      ('IMPORT CONTAINER FACILITATION AND ADMIN CHARGES', 'IMPORT CONTAINER FACILITATION AND ADMIN CHARGES'), ('CONGESTION SURCHARGE', 'CONGESTION SURCHARGE'), ('LINER CHARGES', 'LINER CHARGES'),
      ('DELIVERY ORDER', 'DELIVERY ORDER'), ('STORAGE IMPORT PORT', 'STORAGE IMPORT PORT'), ('BNSF RAIL ACCESSORIAL CHARGES - TRI-AXLE CHASSIS FLIP CHARGES', 'TRI-AXLE CHASSIS FLIP CHARGES'),
      ('BNSF RAIL ACCESSORIAL CHARGES - TRI-AXLE CHASSIS SPLIT CHARGES', 'TRI-AXLE CHASSIS SPLIT CHARGES')) v(erp, zoho) join public.zoho_items q on q.tenant_id = t and q.name = v.zoho loop
    if exists (select 1 from public.invoice_items i where i.tenant_id = t and i.active and i.zoho_item_id_rks is not null and public._zoho_name_key(i.name) = public._zoho_name_key(r.erp)) then continue; end if;
    n := n + 1; v_code := 'ZB-' || right(r.zoho_item_id, 8);
    insert into public.invoice_items (item_code, name, sac_hsn, gst_rate, taxable, default_uom, default_currency, default_rate, zoho_item_id_rks, active, tenant_id)
    values (v_code, r.erp, r.sac, 18, true, 'NOS', 'INR', 0, r.zoho_item_id, true, t) on conflict (tenant_id, item_code) do nothing;
  end loop;
end $x$;

/* the linked ERP item for a line's words: the same name, then the same but for Charges / Fee, then a name the line starts with ("STORAGE IMPORT PORT HPCU2495049") */
create or replace function public._zoho_item_by_name(p_tenant uuid, p_name text) returns uuid language sql stable security definer set search_path to 'public' as $$
  select i.id from public.invoice_items i, lateral (select public._zoho_name_key(p_name) k, public._zoho_name_key(p_name, true) s, public._zoho_name_key(i.name) ik, public._zoho_name_key(i.name, true) isk) x
   where i.tenant_id = p_tenant and i.active and i.zoho_item_id_rks is not null and length(x.k) >= 3
     and (x.ik = x.k or (length(x.s) >= 3 and x.isk = x.s) or (length(x.isk) >= 12 and starts_with(x.k, x.isk)))
   order by (x.ik = x.k) desc, (x.isk = x.s) desc, length(x.isk) desc, i.created_at, i.id limit 1 $$;
revoke all on function public._zoho_item_by_name(uuid, text) from public, anon, authenticated;

do $x$ declare d text := pg_get_functiondef('public.zoho_begin_push(uuid)'::regprocedure);
  a text := 'select coalesce(jsonb_agg(to_jsonb(l) order by l.line_no), ''[]''::jsonb) into v_lines from public.invoice_lines l where l.invoice_id = inv.id;'; begin
  if position(a in d) = 0 then raise exception '3190: zoho_begin_push is not as expected'; end if;
  d := replace(d, 'declare v_update boolean := false;', 'declare v_noitem text; v_update boolean := false;');
  if position('v_noitem text' in d) = 0 then raise exception '3190: zoho_begin_push declares are not as expected'; end if;
  execute replace(d, a, 'if exists (select 1 from public.company_settings cs where cs.tenant_id = inv.tenant_id and cs.legal_name ~* ''^rks'') then -- 3190: every line gets its Zoho item, by its own item or by its name
    select coalesce(jsonb_agg(to_jsonb(l) || jsonb_build_object(''item_id'', x.item) order by l.line_no), ''[]''::jsonb), string_agg(distinct l.particulars, ''; '') filter (where x.item is null)
      into v_lines, v_noitem from public.invoice_lines l
      left join lateral (select coalesce((select i.id from public.invoice_items i where i.id = l.item_id and i.zoho_item_id_rks is not null), public._zoho_item_by_name(inv.tenant_id, l.particulars)) item) x on true
     where l.invoice_id = inv.id;
    if v_noitem is not null then
      raise exception ''Nothing was sent. These charges have no Zoho item yet: %. Link each one to its Zoho item, then send again.'', v_noitem using errcode = ''restrict_violation'';
    end if;
  else
    ' || a || '
  end if;');
end $x$;
