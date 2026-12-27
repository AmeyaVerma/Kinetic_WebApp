#!/usr/bin/env bash
# SQL 4003 and 4004. Search: words in any order, a typing slip, and never a booking of another company. Lines' charges: the newest rate, "on" of "of" bookings, per BL, and who may see them. On a LOCAL copy only, nothing is kept: tests/invoice/search-and-line-charges-db.sh <db>
set -euo pipefail
psql -XAtq -v ON_ERROR_STOP=1 -d "${1:?a local copy}" <<'SQL'
begin;
create function pg_temp.as_(p_name text, t uuid) returns void language plpgsql as $f$ declare u uuid := (select id from public.profiles where name = p_name); begin
  update public.profiles set active_tenant_id = t where id = u;
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('app.auth_tenant_c', '', true);
end $f$;
do $$
declare kl uuid := (select id from tenants where portal_code = 'kinetic'); rks uuid := (select id from tenants where portal_code = 'rks'); t uuid; q text; r jsonb; c jsonb; n int := 0; b uuid[]; me record; seen int := 0; shut int := 0;
begin
  -- the search, as an Admin of both companies: only the open company's bookings, whatever is asked
  foreach t in array array[kl, rks] loop
    perform pg_temp.as_('Siddharth Singh', t);
    foreach q in array array['nhava', 'gemlik', 'booking gemlik', 'nhava gemlk', 'import', '20gp'] loop
      set local role authenticated;
      for r in select x from jsonb_array_elements(coalesce(search_bookings(q, '{}', 50) -> 'rows', '[]')) x loop
        n := n + 1;
        assert exists (select 1 from ff_shipments where id = (r ->> 'id')::uuid and tenant_id = t union all select 1 from bookings where id = (r ->> 'id')::uuid and tenant_id = t), 'another company in the search: ' || q;
      end loop;
      reset role;
    end loop;
  end loop;
  assert n > 20, 'the search finds bookings'; assert not has_function_privilege('anon', 'search_bookings(text,text[],integer)', 'execute'), 'signed in only';
  -- the lines' charges: three bookings of one route made up here
  select array_agg(id) into b from (select f.id from ff_shipments f where f.tenant_id = rks and f.deleted_at is null and not coalesce(f.is_test, false) and coalesce(f.workflow_status, '') <> 'Cancelled' and (select count(*) from ff_containers x where x.ff_shipment_id = f.id) > 2 order by f.id limit 3) z;
  assert array_length(b, 1) = 3; set local session_replication_role = replica;
  update ff_shipments set line_name = 'TEST LINE', port_of_loading = 'Mersin', destination = 'Nhava Sheva', booking_type = 'Import' where id = any (b); update ff_containers set size_type = '20GP' where ff_shipment_id = any (b);
  update sales_purchase_docs set removed_at = now() where ff_shipment_id = any (b);
  insert into sales_purchase_docs (tenant_id, kind, ff_shipment_id, file_name, path, uploaded_by, uploaded_by_name, vendor_invoice_no, inv_date, inv_read)
    select rks, k, b[i], 'x.pdf', 'x/' || gen_random_uuid(), (select id from profiles where name = 'Siddharth Singh'), 'Test', no, d::date, jsonb_build_object('charges', ch::jsonb) from (values
      ('local', 1, 'T1', '2026-12-01', '[{"name":"TERMINAL HANDLING CHARGE","qty":3,"rate":9000,"cur":"INR"},{"name":"HOUSE B/L FEES","qty":1,"rate":3200,"cur":"INR"}]'),
      ('local', 2, 'T2', '2026-12-10', '[{"name":"TERMINAL HANDLING CHARGE","qty":3,"rate":10103,"cur":"INR"},{"name":"HOUSE B/L FEES","qty":1,"rate":3200,"cur":"INR"},{"name":"ONCARRIAGE","qty":3,"rate":9750,"cur":"INR"}]'),
      ('local', 2, 'T2', '2026-12-10', '[{"name":"TERMINAL HANDLING CHARGE","qty":3,"rate":10103,"cur":"INR"}]'),
      ('local', 3, 'T3', '2026-12-11', '[{"name":"STORAGE IMPORT PORT","qty":1,"rate":1596.93,"cur":"INR"}]'), ('local', 3, 'T4', '2026-12-12', '[]'),
      ('freight', 3, 'T5', '2026-12-13', '[{"name":"OCEAN FREIGHT","qty":3,"rate":777,"cur":"USD"}]')) v(k, i, no, d, ch);
  set local session_replication_role = origin; perform pg_temp.as_('Siddharth Singh', rks);
  select x into r from jsonb_array_elements(line_charges_list()) x where x ->> 'line' = 'TEST LINE'; assert (r ->> 'bookings')::int = 3 and (r ->> 'read')::int = 3 and (r ->> 'unread')::int = 1, 'papers counted once: ' || r::text;
  select x into c from jsonb_array_elements(r -> 'charges') x where x ->> 'name' like 'TERMINAL%'; assert (c ->> 'rate')::numeric = 10103 and (c ->> 'low')::numeric = 9000 and c ->> 'on' = '2' and c ->> 'of' = '2' and c ->> 'per' = 'container' and c ->> 'size' = '20GP', 'newest rate: ' || c::text;
  assert position('"OCEAN' in r::text) = 0, 'freight stays out';
  select x into c from jsonb_array_elements(r -> 'charges') x where x ->> 'name' like 'STORAGE%'; assert (c ->> 'rare')::boolean and c ->> 'per' = 'container', 'storage stands apart';
  -- who: RKS only, and only those who may open the page
  perform pg_temp.as_('Siddharth Singh', kl); assert line_charges_list() = '[]', 'nothing in Kinetic';
  for me in select p.name from profiles p join memberships m on m.user_id = p.id and m.tenant_id = rks loop
    perform pg_temp.as_(me.name, rks); if not is_staff() then continue; end if; seen := seen + 1;
    begin perform line_charges_list(); assert is_admin() or can('local_charges.page.view'), me.name || ' saw the charges'; exception when assert_failure then raise; when others then assert not is_admin(), sqlerrm; shut := shut + 1; end;
  end loop;
  assert seen > 1 and shut > 0, 'staff without the right were refused'; assert not has_function_privilege('anon', 'line_charges_list()', 'execute'), 'signed in only';
end $$;
rollback;
SQL
echo "search and lines' charges: database proof passed"
