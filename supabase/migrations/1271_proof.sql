-- 1271 proof (one block, everything rolled back at the end, including the draft number it uses). Applies 1271 inside the block, then as an
-- RKS Admin saves a draft invoice with one line whose name and GST % differ from the Invoice Items master, and checks:
--   a. the saved line keeps the typed name,
--   b. the saved line keeps the typed GST % (and its IGST % or CGST % / SGST % split follows it),
--   c. the Invoice Items master row is unchanged,
--   d. a line with no typed name or rate still takes the master's (the old behaviour),
--   e. a GST % above 100 is refused,
--   f. a party set to SEZ gets IGST and a line with no typed rate at 0%; set to Overseas it gets zero-rated export (no GST).
-- Expected output: one NOTICE per line, starting "ok" or "FAIL".
do $proof$
declare res text[] := '{}'; v_rks uuid; v_party uuid; v_item uuid; v_iname text; v_igst numeric; v_inv uuid; v_txt text; r record;
begin
select id into v_rks from public.tenants where id::text like '1aca8f16%' limit 1;
select id into v_party from public.parties where tenant_id = v_rks and gstin ~ '^[0-9]{2}[A-Z0-9]{13}$' limit 1;
select id, name, gst_rate into v_item, v_iname, v_igst from public.invoice_items where active and gst_rate is not null order by item_code limit 1;
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who select 'ADMIN', m.user_id from public.memberships m where m.tenant_id = v_rks and m.role = 'admin' limit 1;
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; o := 'allowed: ' || coalesce(o, ''); exception when others then o := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return o;
end $f$;

-- apply 1271 inside the block (pasted by the runner from 1271_invoice_line_own_name_and_gst.sql)
-- @@1271@@

res := res || ('info party ' || coalesce(v_party::text, 'NONE') || ', item "' || coalesce(v_iname, 'NONE') || '" at ' || coalesce(v_igst::text, '?') || '%');

-- line 1 typed name + 12.5%; line 2 empty name and no rate (falls back to the master)
v_txt := pg_temp.try_as('ADMIN', format($q$select public.save_invoice(%L::jsonb)::text$q$, jsonb_build_object(
  'doc_type', 'sales', 'party_id', v_party, 'currency', 'INR', 'invoice_date', current_date,
  'lines', jsonb_build_array(
    jsonb_build_object('item_id', v_item, 'particulars', 'Proof own name 1271', 'qty', 1, 'rate', 1000, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', 12.5),
    jsonb_build_object('item_id', v_item, 'particulars', '', 'qty', 1, 'rate', 500, 'currency', 'INR', 'ex_rate', 1)))));
res := res || ((case when v_txt like 'allowed:%' then 'ok' else 'FAIL' end) || ' save: ' || left(v_txt, 160));
if v_txt like 'allowed:%' then
  v_inv := substr(v_txt, 10)::uuid;
  for r in select line_no, particulars, gst_rate, igst_rate, cgst_rate, sgst_rate from public.invoice_lines where invoice_id = v_inv order by line_no loop
    if r.line_no = 1 then
      res := res || ((case when r.particulars = 'Proof own name 1271' then 'ok' else 'FAIL' end) || ' a. typed name kept: ' || r.particulars);
      res := res || ((case when r.gst_rate = 12.5 and (r.igst_rate = 12.5 or (r.cgst_rate = 6.25 and r.sgst_rate = 6.25)) then 'ok' else 'FAIL' end)
        || ' b. typed GST kept: ' || r.gst_rate || ' (IGST ' || r.igst_rate || ', CGST ' || r.cgst_rate || ', SGST ' || r.sgst_rate || ')');
    else
      res := res || ((case when r.particulars = v_iname and r.gst_rate = v_igst then 'ok' else 'FAIL' end) || ' d. blank line takes the master: ' || r.particulars || ' at ' || r.gst_rate);
    end if;
  end loop;
end if;
select name, gst_rate into r from public.invoice_items where id = v_item;
res := res || ((case when r.name = v_iname and r.gst_rate = v_igst then 'ok' else 'FAIL' end) || ' c. master unchanged: ' || r.name || ' at ' || r.gst_rate);

v_txt := pg_temp.try_as('ADMIN', format($q$select public.save_invoice(%L::jsonb)::text$q$, jsonb_build_object(
  'doc_type', 'sales', 'party_id', v_party, 'currency', 'INR', 'invoice_date', current_date,
  'lines', jsonb_build_array(jsonb_build_object('item_id', v_item, 'particulars', 'x', 'qty', 1, 'rate', 10, 'currency', 'INR', 'ex_rate', 1, 'gst_rate', 150)))));
res := res || ((case when v_txt like 'refused:%GST%' then 'ok' else 'FAIL' end) || ' e. GST above 100 refused: ' || left(v_txt, 120));

-- f. GST treatment (the party change is rolled back with everything else)
update public.parties set gst_treatment = 'business_sez' where id = v_party;
v_txt := pg_temp.try_as('ADMIN', format($q$select public.save_invoice(%L::jsonb)::text$q$, jsonb_build_object(
  'doc_type', 'sales', 'party_id', v_party, 'currency', 'INR', 'invoice_date', current_date,
  'lines', jsonb_build_array(jsonb_build_object('item_id', v_item, 'particulars', '', 'qty', 1, 'rate', 100, 'currency', 'INR', 'ex_rate', 1)))));
if v_txt like 'allowed:%' then
  select i.tax_treatment || ' / line ' || l.gst_rate into v_txt from public.invoices i join public.invoice_lines l on l.invoice_id = i.id where i.id = substr(v_txt, 10)::uuid;
end if;
res := res || ((case when v_txt = 'IGST / line 0.00' or v_txt = 'IGST / line 0' then 'ok' else 'FAIL' end) || ' f. SEZ party: ' || v_txt);
update public.parties set gst_treatment = 'overseas' where id = v_party;
v_txt := pg_temp.try_as('ADMIN', format($q$select public.save_invoice(%L::jsonb)::text$q$, jsonb_build_object(
  'doc_type', 'sales', 'party_id', v_party, 'currency', 'INR', 'invoice_date', current_date,
  'lines', jsonb_build_array(jsonb_build_object('item_id', v_item, 'particulars', '', 'qty', 1, 'rate', 100, 'currency', 'INR', 'ex_rate', 1)))));
if v_txt like 'allowed:%' then
  select i.tax_treatment || ' / tax ' || i.tax_total into v_txt from public.invoices i where i.id = substr(v_txt, 10)::uuid;
end if;
res := res || ((case when v_txt like 'ZERO_RATED_LUT / tax 0%' then 'ok' else 'FAIL' end) || ' f. Overseas party: ' || v_txt);

foreach v_txt in array res loop raise notice '%', v_txt; end loop;
raise exception 'proof finished, rolling back';
exception when others then
  if sqlerrm <> 'proof finished, rolling back' then raise notice 'FAIL proof stopped: %', sqlerrm; end if;
end $proof$;
