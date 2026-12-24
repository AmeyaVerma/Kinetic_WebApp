/* 3230 (Siddharth, 24 Dec; Sudarshan sir's screenshot: "Even though the item name is the same in both places, the invoice is not linking in Zoho"). The ERP looked in its
   own copy of Zoho's item list, and that copy was from 19 Dec: it changed only when an Admin pressed Reload. Now the edge function zoho-items (read only on Zoho) copies
   the list every hour, and the moment a send finds a charge with no Zoho item. This file links what the fresh list brings. */

-- after a fresh copy: an ERP item with no link takes the Zoho item of its own name; a charge on an unsent invoice whose name is a Zoho item gets an ERP item for it
create or replace function public.zoho_link_items(p_tenant uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare n_link int; n_add int;
begin
  if not exists (select 1 from public.company_settings where tenant_id = p_tenant and legal_name ~* '^rks') then return jsonb_build_object('linked', 0, 'added', 0); end if;
  update public.invoice_items i set zoho_item_id_rks = z.id
    from (select public._zoho_name_key(q.name) k, min(q.zoho_item_id) id from public.zoho_items q where q.tenant_id = p_tenant and coalesce(q.status, 'active') = 'active' group by 1) z
   where i.tenant_id = p_tenant and i.active and i.zoho_item_id_rks is null and length(z.k) >= 3 and z.k = public._zoho_name_key(i.name);
  get diagnostics n_link = row_count;
  insert into public.invoice_items (item_code, name, sac_hsn, gst_rate, taxable, default_uom, default_currency, default_rate, zoho_item_id_rks, active, tenant_id)
  select distinct on (q.zoho_item_id) 'ZB-' || right(q.zoho_item_id, 8), q.name, q.sac, 18, true, 'NOS', 'INR', 0, q.zoho_item_id, true, p_tenant
    from public.zoho_items q
    join public.invoice_lines l on public._zoho_name_key(l.particulars) = public._zoho_name_key(q.name)
    join public.invoices v on v.id = l.invoice_id and v.tenant_id = p_tenant and v.type = 'AR' and v.made_in_erp and v.deleted_at is null and v.zoho_invoice_id is null
   where q.tenant_id = p_tenant and coalesce(q.status, 'active') = 'active' and length(public._zoho_name_key(q.name)) >= 3
     and not exists (select 1 from public.invoice_items i where i.tenant_id = p_tenant and i.active and i.zoho_item_id_rks = q.zoho_item_id)
  on conflict (tenant_id, item_code) do nothing;
  get diagnostics n_add = row_count;
  return jsonb_build_object('linked', n_link, 'added', n_add);
end $$;
revoke all on function public.zoho_link_items(uuid) from public, anon, authenticated; grant execute on function public.zoho_link_items(uuid) to service_role;

-- a line finds its item by the ERP item's name (as before) or by the name that item has in Zoho now, so an item renamed in Zoho is found too
create or replace function public._zoho_item_by_name(p_tenant uuid, p_name text) returns uuid language sql stable security definer set search_path to 'public' as $$
  select i.id from public.invoice_items i left join public.zoho_items z on z.tenant_id = i.tenant_id and z.zoho_item_id = i.zoho_item_id_rks,
         lateral (select public._zoho_name_key(p_name) k, public._zoho_name_key(p_name, true) s, public._zoho_name_key(i.name) ik, public._zoho_name_key(i.name, true) isk, public._zoho_name_key(z.name) zk) x
   where i.tenant_id = p_tenant and i.active and i.zoho_item_id_rks is not null and length(x.k) >= 3
     and (x.ik = x.k or x.zk = x.k or (length(x.s) >= 3 and x.isk = x.s) or (length(x.isk) >= 12 and starts_with(x.k, x.isk)))
   order by (x.ik = x.k) desc, (x.zk = x.k) desc, (x.isk = x.s) desc, length(x.isk) desc, i.created_at, i.id limit 1 $$;
revoke all on function public._zoho_item_by_name(uuid, text) from public, anon, authenticated;

-- the message says what to do
do $x$ declare d text := pg_get_functiondef('public.zoho_begin_push(uuid)'::regprocedure); a text := 'Link each one to its Zoho item, then send again.'; begin
  if position(a in d) = 0 then raise exception '3230: zoho_begin_push is not as expected'; end if;
  execute replace(d, a, 'Add an item with the same name in Zoho Books, then press Link to Zoho again.');
end $x$;

-- every hour, with the sales and purchases sync's own key
create or replace function public.zoho_items_tick() returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_url text := public.zoho_books_cfg('function_url', ''); v_key text := public.zoho_books_cfg('cron_key', '');
begin
  if public.zoho_books_cfg('enabled', 'off') <> 'on' or to_regnamespace('net') is null or v_url !~ '/zoho-books-sync$' or v_key = '' then return 0; end if;
  perform net.http_post(url := regexp_replace(v_url, 'zoho-books-sync$', 'zoho-items'), headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-key', v_key), body := '{}'::jsonb, timeout_milliseconds := 30000);
  return 1;
end $$;
revoke all on function public.zoho_items_tick() from public, anon, authenticated;
select cron.schedule('zoho-items', '25 * * * *', 'select public.zoho_items_tick()');
