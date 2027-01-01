-- F57, F62, F63, F170: every screen's figure comes from one place. Run on a local copy of the database, as its owner:
--   psql -d <copy> -v ON_ERROR_STOP=1 -v admin=<user id of an RKS Admin> -v staff=<user id of an RKS person who is not an Admin> -f tests/finance/rks-figures-db.sql
-- Nothing is kept: it all runs in one transaction that is rolled back.
begin;
select set_config('t.admin', :'admin', true), set_config('t.staff', :'staff', true) \g /dev/null
create function pg_temp.become(p uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true);
  update public.profiles set active_tenant_id = (select id from public.tenants where name ilike 'rks%' limit 1) where id = p;
  perform set_config('app.auth_tenant_c', '', true), set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true);
end $$;
do $$
declare v_t uuid := (select id from public.tenants where name ilike 'rks%' limit 1); o jsonb; r jsonb; a numeric; b numeric; f text; n int; v_ff uuid; v_inv uuid; v_doc uuid;
begin
  -- the rule itself, on made-up bookings (4083): closed only, freight from the rates card, local = local sales less local purchases, whatever the freight terms
  perform pg_temp.become(current_setting('t.admin')::uuid), set_config('role', 'postgres', true), set_config('session_replication_role', 'replica', true);
  insert into public.ff_shipments (tenant_id, ref, mode, booking_type, mbl_freight_terms, number_of_containers, size_of_container, customer_name) values (v_t, 'ZZ-COLLECT', 'Sea FCL', 'Import', 'Collect', '2', '20GP', 'ZZ TEST') returning id into v_ff;
  insert into public.zoho_books_docs (tenant_id, kind, zoho_id, number, party_name, status, doc_date, currency, sub_total, total, balance, match_text, ff_shipment_id, match_state)
    values (v_t, 'bill', 'zzb1', 'ZZB1', 'LINE', 'open', current_date, 'INR', 700, 735, 735, 'SEA FREIGHT', v_ff, 'picked'), (v_t, 'bill', 'zzb2', 'ZZB2', 'LINE', 'open', current_date, 'INR', 100, 118, 118, 'TERMINAL HANDLING CHARGE', v_ff, 'picked');
  if (select x.complete or x.missing <> array['Booking not closed', 'Sell', 'Buy'] or x.cost_inr <> 800 from public._rks_profit(v_t) x where x.booking_id = v_ff) then raise exception 'Collect without a sales invoice'; end if;
  insert into public.invoices (tenant_id, series, type, doc_kind, status, made_in_erp, ff_shipment_id, party_name, invoice_date, currency, subtotal, tax_total, grand_total, total_inr, erp_ref)
    values (v_t, 'ZZ', 'AR', 'Proforma', 'Draft', true, v_ff, 'ZZ TEST', current_date, 'INR', 1000, 180, 1180, 1180, 'ZZPF1');
  update public.ff_shipments set closed_at = now() where id = v_ff;
  if (select x.profit_inr is not null or x.complete or x.missing <> array['Sell', 'Buy'] or x.proforma_inr <> 1000 from public._rks_profit(v_t) x where x.booking_id = v_ff) then raise exception 'closed without rates: in no figure'; end if;
  update public.ff_shipments set mbl_freight_terms = 'Prepaid' where id = v_ff;
  if (select x.complete or x.missing <> array['Sell', 'Buy'] from public._rks_profit(v_t) x where x.booking_id = v_ff) then raise exception 'Prepaid needs buy and sell'; end if;
  insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, buy_rate, sell_rate) values (v_t, v_ff, '20GP''', 'INR', 100, 150);
  if (select x.profit_inr <> 2 * 50 + 1000 - 100 or x.freight_margin_inr <> 100 or not x.complete from public._rks_profit(v_t) x where x.booking_id = v_ff) then raise exception 'freight 100 + local 900: the line''s freight invoice is the buy and no local cost'; end if;
  update public.ff_shipments set mbl_freight_terms = 'Collect' where id = v_ff;
  if (select x.profit_inr <> 1000 from public._rks_profit(v_t) x where x.booking_id = v_ff) then raise exception 'Collect is counted the same way'; end if;
  perform set_config('session_replication_role', 'origin', true);

  -- a second copy: the same number, or the number as a word in the other's file name, or the same file; never two numbers that differ
  if not (public._purchase_same('INMUMPM260088640', 'x.pdf', null, 'MSC', null, '7_INMUMPM260088640_45.PDF', null, 'MSC') and public._purchase_same(null, 'scan_20261224.pdf', 10, null, null, 'scan_20261224.pdf', 10, null)) then raise exception 'a second copy is missed'; end if;
  if public._purchase_same('INMUMPM260088640', 'x.pdf', null, 'MSC', null, '7_INMUMPM2600886401_45.PDF', null, 'MSC') or public._purchase_same(null, 'scan_20261224.pdf', 10, null, null, 'scan_20261224.pdf', 11, null)
     or public._purchase_same('A1', 'scan_20261224.pdf', 10, null, 'A2', 'scan_20261224.pdf', 10, null) or public._purchase_same('101', 'a.pdf', 1, 'MSC', '101', 'b.pdf', 2, 'ABC Transport') then raise exception 'a different invoice is called a copy'; end if;
  if exists (select 1 from public.tenants t cross join lateral public._purchase_copies(t.id) where not public.is_rks_tenant(t.id)) then raise exception 'copies are looked for at RKS only'; end if;

  -- one total everywhere
  select coalesce(sum(x.inr) filter (where x.part <> 'group'), 0) into a from public._rks_owed(v_t) x;
  perform pg_temp.become(current_setting('t.admin')::uuid);
  o := public.rks_customers_owe(true); r := public.md_company_report();
  if (o->>'inr')::numeric <> a then raise exception 'Home %, list %', o->>'inr', a; end if;
  if (select sum((p.value->>'inr')::numeric) from jsonb_each(o->'parts') p where p.key <> 'group') <> a then raise exception 'the parts do not add up'; end if;
  if abs((select sum((x->>'inr')::numeric) from jsonb_array_elements(r->'owed') x where x->>'part' <> 'group') - a) > 20 then raise exception 'Company report owes a different total'; end if;
  if (select sum(x.balance_inr) from public.fin_staff_ar('open', '2000-01-01', '2100-01-01') x where x.party !~* '^(kinetic|rks|fedrex)\M') <> a then raise exception 'Finance Receivables gives a different total'; end if;
  if -- 4032: a proforma without approval is in the report with its reason, and is not owed
     (select sum(x.balance * (select case when i.currency = 'INR' then 1 else i.fx_rate end from public.invoices i where i.id = x.invoice_id)) from public.rks_invoice_report(false) x where x.party_name !~* '^(kinetic|rks|fedrex)\M' and x.pay_status not in ('Not sent for approval', 'Waiting for approval', 'Rejected')) <> (o->'parts'->'tax'->>'inr')::numeric + (o->'parts'->'proforma'->>'inr')::numeric then raise exception 'Invoicing gives a different total'; end if;

  -- one profit everywhere
  select sum(x.profit_inr) into a from public.rks_booking_profit() x where x.complete;
  if (select sum((x->>'profit')::numeric) from jsonb_array_elements(r->'profit') x where jsonb_array_length(x->'missing') = 0) <> a then raise exception 'Company report gives a different profit'; end if;
  if (select sum(x.sell_inr - x.cost_zoho_inr) from public.profit_actual() x) <> a or (select sum(x.sell_inr_total - x.cost_inr_total) from public.profit_by_shipment() x) <> a then raise exception 'Reports give a different profit'; end if;
  select sum(public.fin_inr(x.gp)), count(*) filter (where (x.gp->>'open')::numeric > 0 and public.fin_inr(x.gp) <> 0) into b, n from public.fin_booking_profit('rks', null, null) x where x.has_actual;
  if n > 0 then raise exception 'a booking with something missing shows a profit'; end if;
  if b <> (select sum(x.profit_inr) from public.rks_booking_profit() x join public.fin_booking_profit('rks', null, null) y on y.booking_id = x.booking_id where x.complete) then raise exception 'Finance gives a different profit'; end if;
  if (select sum(public.fin_inr(x.gp)) from public.fin_sales('rks', null, null, 'customer') x) <> b then raise exception 'Sales and GP by customer does not add up to the bookings'; end if;

  -- staff: no profit by any road
  perform pg_temp.become(current_setting('t.staff')::uuid);
  foreach f in array array['public.rks_booking_profit()', 'public.md_company_report()', 'public.fin_booking_profit(''rks'', null, null)', 'public.fin_sales(''rks'', null, null, ''customer'')', 'public.fin_owner_figures(''rks'', current_date)', 'public.fin_customer_profit(''rks'', null, null)', 'public.fin_leakage(''rks'', null, null)', 'public._rks_profit(''' || v_t || ''')', 'public._rks_owed(''' || v_t || ''')', 'public.profit_actual()'] loop
    begin execute 'select 1 from ' || f || ' limit 1'; raise exception 'staff could read %', f using errcode = 'P0004'; exception when insufficient_privilege then null; end;
  end loop;
  if exists (select 1 from public.profit_by_shipment()) or exists (select 1 from public.fin_unbilled_jobs('rks', null, null, current_date) x where x.est_gp is not null) then raise exception 'staff could read a profit'; end if;
  perform set_config('role', 'postgres', true);
  raise notice 'rks figures: all checks passed';
end $$;
rollback;
