-- 4096: a Local invoice that starts from the customer's last one for the same line, POL and final destination. On a LOCAL copy with 4096; everything rolls back.
begin;
\ir ../payments/people.sql
create function pg_temp.names(j jsonb) returns text language sql as $$ select string_agg(concat_ws(' ', z ->> 'name', (z ->> 'qty')::float, z ->> 'currency', (z ->> 'rate')::float), '; ' order by o) from jsonb_array_elements(j -> 'lines') with ordinality q(z, o) $$;
grant execute on all functions in schema pg_temp to authenticated;
set local session_replication_role = replica;
do $s$ declare c text; t uuid; p uuid; f record; x uuid; i uuid; b uuid[]; begin
  foreach c in array array['rks', 'kinetic'] loop
    t := pg_temp.co(c); p := gen_random_uuid();
    insert into public.parties (id, tenant_id, display_name, legal_name, code, state) values (p, t, 'TEST Past Tiles', 'TEST Past Tiles', 'TEST-PAST-' || c, 'Maharashtra'); insert into k_ values (c || '_p', p);
    insert into public.lc_from_past (tenant_id, party_id) values (t, p);
    -- 1 MSC Mersin to Tumb, 10 boxes; 2 the same a month later, 4 boxes; 3 MSC Mersin to Nhava Sheva; 4 the new one, to Tumb, 6 boxes; 5 CMA; 6 no POL; 7 one box only, Gemlik; 8 new, Gemlik, 3 boxes
    for f in select * from (values (1, 'TEST Line A', 'Mersin', 'Nhava Sheva', 'ICD TUMB', 10), (2, 'Test line a', 'Mersin', 'Nhava Sheva', 'ICD TUMB', 4), (3, 'TEST Line A', 'Mersin', 'Nhava Sheva', null, 7), (4, 'TEST Line A', 'Mersin', 'Nhava Sheva', 'ICD Tumb', 6),
                                   (5, 'TEST Line B', 'Mersin', 'Nhava Sheva', 'ICD TUMB', 6), (6, 'TEST Line A', null, 'Nhava Sheva', null, 2), (7, 'TEST Line A', 'Gemlik', 'Nhava Sheva', null, 1), (8, 'TEST Line A', 'Gemlik', 'Jawaharlal Nehru (Nhava Sheva)', null, 3)) v(n, ln, pol, pod, fpod, q) loop
      x := gen_random_uuid(); insert into k_ values (c || '_' || f.n, x);
      insert into public.ff_shipments (id, tenant_id, ref, booking_type, mode, line_name, port_of_loading, destination, fpod, number_of_containers, size_of_container, container_type, booking_party_id, customer_name)
        values (x, t, 'TEST-PAST-' || c || f.n, 'Import', 'Sea FCL', f.ln, f.pol, f.pod, f.fpod, f.q::text, '20', 'GP', p, 'TEST Past Tiles');
    end loop;
    for f in select * from (values (1, 1, '2026-10-01', 'TESTBOX FEE', 10, 9000, 'local', 'Tax Invoice'), (2, 2, '2026-11-01', 'TESTBOX FEE', 4, 10103, 'local', 'Tax Invoice'), (3, 3, '2026-11-20', 'TOLL', 7, 599, 'local', 'Tax Invoice'),
                                   (4, 2, '2026-12-01', 'Damage', 1, 30077, null, 'Tax Invoice'), (5, 1, '2026-12-05', 'TESTBOX FEE', 10, 1, 'additional_local', 'Tax Invoice'), (6, 7, '2026-12-01', 'Gate charges', 1, 700, 'local', 'Tax Invoice'), (7, 1, '2026-12-20', 'TESTBOX FEE', 10, 2, 'local', 'Proforma')) v(n, b, d, nm, q, r, bt, k) loop
      i := gen_random_uuid(); insert into k_ values (c || '_i' || f.n, i);
      insert into public.invoices (id, tenant_id, type, doc_kind, bill_type, erp_ref, series, fy_code, seq, invoice_date, party_id, party_name, ff_shipment_id, status, currency, total_inr, grand_total)
        values (i, t, 'AR', f.k, f.bt, 'TEST-PI' || f.n || c, 'TESTP' || c, '2627', f.n, f.d::date, p, 'TEST Past Tiles', pg_temp.id(c || '_' || f.b), case f.k when 'Proforma' then 'Draft' else 'Paid' end, 'INR', 1000, 1000);
      insert into public.invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, rate, currency, ex_rate, gst_rate, sac_code, uom) values (t, i, 1, f.nm, f.q, f.r, 'INR', 1, 18, '996711', 'NOS');
      if f.nm <> 'Damage' then insert into public.invoice_lines (tenant_id, invoice_id, line_no, particulars, qty, rate, currency, ex_rate, gst_rate, sac_code, uom)
        values (t, i, 2, 'TESTDOC & SEAL FEES', 1, 7300, 'INR', 1, 18, '996719', 'NOS'), (t, i, 3, 'EMERGENCY FUEL SURCHARGE', f.q, 65, 'USD', 95, 18, '996799', 'NOS'), (t, i, 4, 'FREIGHT CERTIFICATE', 1, 1500, 'INR', 1, 18, '996799', 'NOS'); end if;
    end loop;
  end loop;
end $s$;
set local session_replication_role = origin;
do $t$ declare c text; j jsonb; n jsonb; p uuid; z uuid; begin
  foreach c in array array['rks', 'kinetic'] loop
    p := pg_temp.id(c || '_p'); perform pg_temp.be('sud', c);
    j := public.lc_for_invoice(pg_temp.id(c || '_4'), null, p);
    perform pg_temp.eq(c || ' newest full invoice of the same line, POL and destination', j -> 'past' ->> 'no', 'TEST-PI2' || c);
    perform pg_temp.eq(c || ' its items and rates, for this booking''s containers', pg_temp.names(j), 'TESTBOX FEE 6 INR 10103; TESTDOC & SEAL FEES 1 INR 7300; EMERGENCY FUEL SURCHARGE 6 USD 65'::text);
    perform pg_temp.yes(c || ' USD at the rate of the day, not the old one', (select (x ->> 'ex_rate')::numeric <> 95 from jsonb_array_elements(j -> 'lines') x where x ->> 'currency' = 'USD'));
    perform pg_temp.eq(c || ' what is there is not added twice', pg_temp.names(public.lc_for_invoice(pg_temp.id(c || '_4'), null, p, null, null, '[{"name":"Testbox charges","qty":6,"rate":1,"uom":"NOS","currency":"INR"},{"name":"Testdoc & seal fee","qty":1,"rate":1,"uom":"NOS","currency":"INR"}]')), 'EMERGENCY FUEL SURCHARGE 6 USD 65'::text);
    j := public.lc_for_invoice(pg_temp.id(c || '_5'), null, p);
    perform pg_temp.yes(c || ' another line: nothing filled, and it says for what', j -> 'past' = 'null' and j -> 'lines' = '[]' and j -> 'need' ->> 'line' = 'TEST Line B');
    j := public.lc_for_invoice(pg_temp.id(c || '_6'), null, p); perform pg_temp.yes(c || ' no POL: nothing filled', j -> 'past' = 'null' and j -> 'lines' = '[]' and j -> 'need' ->> 'pol' is null);
    j := public.lc_for_invoice(pg_temp.id(c || '_8'), null, p);
    perform pg_temp.eq(c || ' from a one-container invoice: known charges per container, the unknown one asked', pg_temp.names(j) || ' | ' || (j -> 'notes' ->> 0), 'Gate charges 1 INR 700; TESTDOC & SEAL FEES 1 INR 7300; EMERGENCY FUEL SURCHARGE 3 USD 65 | TEST-PI6' || c || ' was for one container. Check whether these are per container: Gate charges.');
    j := public.lc_past_invoices(pg_temp.id(c || '_4'), p);
    perform pg_temp.eq(c || ' the list: same route first, one per booking, no extra, damage or proforma', (select string_agg((x ->> 'no') || case when (x ->> 'same')::boolean then '*' else '' end, ' ' order by o) from jsonb_array_elements(j) with ordinality q(x, o)), format('TEST-PI2%1$s* TEST-PI1%1$s* TEST-PI6%1$s TEST-PI3%1$s', c));
    -- the check beside the lines: against that invoice, never "less than agreed"
    n := public.lc_check_lines(pg_temp.id(c || '_4'), null, p, null, '[{"i":0,"name":"TESTBOX FEE","uom":"NOS","qty":6,"rate":9000,"currency":"INR","ex":1},{"i":1,"name":"TESTDOC & SEAL FEES","uom":"NOS","qty":1,"rate":7300,"currency":"INR","ex":1}]');
    perform pg_temp.eq(c || ' check: differs from the last one, no reason asked', concat_ws(' ', n ->> 'under', n -> 'rows' -> 0 ->> 'last_no', (n -> 'rows' -> 0 ->> 'last')::float, n -> 'rows' -> 1 ->> 'last'), 'false TEST-PI2' || c || ' 10103');
    perform pg_temp.back(); insert into public.invoice_items (tenant_id, item_code, name, sac_hsn, gst_rate, active) values (pg_temp.co(c), 'TEST-' || c, 'TESTDOC AND SEAL CHARGES', '996719', 18, true) returning id into z;
    perform pg_temp.be('sud', c); j := public.lc_for_invoice(pg_temp.id(c || '_4'), null, p);
    perform pg_temp.yes(c || ' an older wording takes the item of the list; one without an item is named', j -> 'lines' -> 1 ->> 'item_id' = z::text and j -> 'lines' -> 1 ->> 'name' = 'TESTDOC AND SEAL CHARGES' and (j -> 'notes')::text like '%choose the item on the line: TESTBOX FEE.%');
    -- another customer, and the other company
    perform pg_temp.back(); delete from public.lc_from_past where party_id = p; perform pg_temp.be('sud', c);
    perform pg_temp.yes(c || ' a customer not on the list: as before, and no list', not (public.lc_for_invoice(pg_temp.id(c || '_4'), null, p) ? 'past') and public.lc_past_invoices(pg_temp.id(c || '_4'), p) is null);
    perform pg_temp.back(); insert into public.lc_from_past (tenant_id, party_id) values (pg_temp.co(c), p);
    perform pg_temp.be('sud', case c when 'rks' then 'kinetic' else 'rks' end); perform pg_temp.yes(c || ' the other company sees nothing', public.lc_past_invoices(pg_temp.id(c || '_4'), p) is null);
    perform pg_temp.no('select * from public.lc_from_past', 'permission denied');
    perform pg_temp.back();
  end loop;
end $t$;
rollback;
