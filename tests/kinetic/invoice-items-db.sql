-- 4019: Kinetic's Invoice items list: loaded once, no name twice, the left-out ones stay off when Zoho's list is read, a new Zoho item still comes in, RKS untouched. Run on a local copy that has 4019; nothing is kept.
\set QUIET 1
begin;
do $t$ declare v_t uuid; v_rks bigint; n int; r jsonb; rows jsonb; begin
  select id into v_t from tenants where kl_tenant(id);
  select sum(hashtext(to_jsonb(i)::text)::bigint) into v_rks from invoice_items i where is_rks_tenant(i.tenant_id);
  select count(*) into n from (select 1 from invoice_items where tenant_id = v_t and active group by regexp_replace(lower(name), '[^a-z0-9]', '', 'g') having count(*) > 1) x;
  if n <> 0 then raise exception 'FAIL: % names twice on the list', n; end if;
  if exists (select 1 from invoice_items where tenant_id = v_t and (active = left_out or left_out and coalesce(review_notes, '') = '' or default_rate <> 0 or zoho_item_id_kinetic is null)) then raise exception 'FAIL: a row is not as meant'; end if;
  if exists (select 1 from invoice_items where tenant_id = v_t and active and applies_to is null) then raise exception 'FAIL: an item that no invoice can pick'; end if;
  -- Zoho's list comes in with every item active, as Zoho has them, and one that is new
  select jsonb_agg(jsonb_build_object('item_id', zoho_item_id_kinetic, 'name', name, 'sac', sac_hsn, 'status', 'active', 'tax_percentage', 18)) into rows from invoice_items where tenant_id = v_t;
  r := zoho_ingest_items(v_t, 'kinetic', rows || jsonb_build_array(jsonb_build_object('item_id', '99', 'name', 'BRAND NEW CHARGE', 'status', 'active', 'tax_percentage', 18)), true);
  if exists (select 1 from invoice_items where tenant_id = v_t and left_out and active) then raise exception 'FAIL: the sync switched a left-out item on'; end if;
  if (r ->> 'erp_items_added')::int <> 1 or not exists (select 1 from invoice_items where tenant_id = v_t and name = 'BRAND NEW CHARGE' and active and not left_out) then raise exception 'FAIL: the new item did not come in: %', r; end if;
  -- switched off in Zoho goes off here; a left-out item an Admin ticked on stays on
  update invoice_items set active = true where id = (select id from invoice_items where tenant_id = v_t and left_out order by item_code limit 1);
  perform zoho_ingest_items(v_t, 'kinetic', jsonb_set(rows, '{0,status}', '"inactive"'), true);
  if (select count(*) from invoice_items where tenant_id = v_t and left_out and active) <> 1 then raise exception 'FAIL: the Admin''s tick did not stay'; end if;
  if v_rks is distinct from (select sum(hashtext(to_jsonb(i)::text)::bigint) from invoice_items i where is_rks_tenant(i.tenant_id)) then raise exception 'FAIL: RKS''s list changed'; end if;
  raise notice 'ok: % on the list, % left out', (select count(*) from invoice_items where tenant_id = v_t and not left_out) - 1, (select count(*) from invoice_items where tenant_id = v_t and left_out);
end $t$;
rollback;
