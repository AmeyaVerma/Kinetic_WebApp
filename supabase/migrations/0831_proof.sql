-- Rolled-back proof for 0831. Ends with a forced error, so everything is undone.
begin;
-- BEFORE, as RKS staff (Chitra-type login 0137b53c)
select set_config('request.jwt.claims', '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}', true);
set local role authenticated;
select set_config('proof.before', (select format('staff reads table: rows=%s sell=%s quoted=%s owner=%s', count(*), count(sell_amount), count(quoted_sell), count(sales_owner_id)) from public.ff_shipments), true);
reset role;
\i 0831_hide_booking_sell_from_staff.sql
-- AFTER, staff
select set_config('request.jwt.claims', '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}', true);
set local role authenticated;
do $$
declare a text; b text; c text; d text; e text; t text;
begin
  select format('staff list fn: rows=%s sell=%s quoted=%s owner=%s', count(*), count(sell_amount), count(quoted_sell), count(sales_owner_id)) into a from public.ff_shipments_read();
  begin perform sell_amount from public.ff_shipments limit 1; b := 'staff direct sell: READABLE (bad)';
  exception when insufficient_privilege then b := 'staff direct sell: blocked'; end;
  select format('staff plain cols: rows=%s', count(ref)) into c from public.ff_shipments;
  select format('staff tracker ff: rows=%s owner=%s', count(*), count(sales_owner_id)) into d from public.tracker_view where kind = 'ff';
  select format('staff money fn rows=%s', count(*)) into e from public.ff_booking_money(array(select id from public.ff_shipments));
  -- AFTER, RKS admin
  perform set_config('request.jwt.claims', '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}', true);
  perform set_config('role', 'authenticated', true);
  select format('admin list fn: rows=%s sell=%s quoted=%s | admin money fn rows=%s', count(*), count(sell_amount), count(quoted_sell),
         (select count(*) from public.ff_booking_money(array(select id from public.ff_shipments)))) into t from public.ff_shipments_read();
  raise exception E'PROOF (rolled back)\nBEFORE %\nAFTER %\n%\n%\n%\n%\n%', current_setting('proof.before'), a, b, c, d, e, t;
end $$;
