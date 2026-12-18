-- 1270 proof. Run as ONE transaction, nothing kept:  begin;  <1270_purchase_tds_slabs.sql>  <this block>  rollback;
-- Checks: a. Admin adds a slab, staff without the payables edit tick cannot; b. picking the slab on an approved purchase bill copies
-- name and rate and computes tds_amount = rate % of amount_inr; c. payables_list shows the balance net of TDS; d. paying the net
-- marks the bill Paid. Expected output: one NOTICE per line, starting "ok" or "FAIL".
do $proof$
declare v_rks uuid; v_admin uuid; v_staff uuid; v_bill public.vendor_bills%rowtype; v_slab uuid; v_bal numeric; v_txt text;
begin
  select id into v_rks from public.tenants where id::text like '1aca8f16%' limit 1;
  select user_id into v_admin from public.memberships where tenant_id = v_rks and role = 'admin' limit 1;
  select user_id into v_staff from public.memberships where tenant_id = v_rks and role = 'staff' limit 1;

  perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into public.tds_slabs (name, rate) values ('194C Contractor - company (proof)', 2) returning id into v_slab;
  raise notice '% a. Admin added a slab', case when v_slab is not null then 'ok' else 'FAIL' end;
  select * into v_bill from public.vendor_bills where purchase and tenant_id = v_rks and status in ('Approved','Part paid') and not locked order by created_at desc limit 1;
  if v_bill.id is null then raise notice 'FAIL b-d. no approved unpaid purchase bill to test on';
  else
    perform public.set_purchase_tds(v_bill.id, v_slab);
    select * into v_bill from public.vendor_bills where id = v_bill.id;
    raise notice '% b. TDS % on % = % (name %)', case when v_bill.tds_amount = round(v_bill.amount_inr * 0.02, 2) and v_bill.tds_rate = 2 then 'ok' else 'FAIL' end, v_bill.tds_rate, v_bill.amount_inr, v_bill.tds_amount, v_bill.tds_name;
    select balance into v_bal from public.payables_list() where id = v_bill.id;
    raise notice '% c. payables balance % = % - % - %', case when v_bal = v_bill.amount_inr - v_bill.tds_amount - v_bill.paid_inr then 'ok' else 'FAIL' end, v_bal, v_bill.amount_inr, v_bill.tds_amount, v_bill.paid_inr;
    perform public.record_purchase_payment(v_bill.id, v_bal, 'PROOF1270', (now() at time zone 'Asia/Kolkata')::date);
    select status into v_txt from public.vendor_bills where id = v_bill.id;
    raise notice '% d. paying the net leaves the bill %', case when v_txt = 'Paid' then 'ok' else 'FAIL' end, v_txt;
  end if;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin
    insert into public.tds_slabs (name, rate) values ('staff try (proof)', 1);
    raise notice 'FAIL a2. staff added a slab';
  exception when others then raise notice 'ok a2. staff refused: %', sqlerrm;
  end;
  execute 'reset role';
  raise exception 'rolled back on purpose';
exception when others then
  if sqlerrm <> 'rolled back on purpose' then raise notice 'FAIL: %', sqlerrm; end if;
end $proof$;
