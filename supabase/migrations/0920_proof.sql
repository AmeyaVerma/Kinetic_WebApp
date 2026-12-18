-- Rolled-back proof for 0920: ff_tranship_vessels gets pod_eta and fpod_eta, FPOD ETA before POD ETA is refused; nothing is kept.
begin;
\i 0920_tranship_pod_fpod_eta.sql
-- 1. both columns exist as dates (expect 2 rows, data_type date)
select column_name, data_type from information_schema.columns
 where table_schema = 'public' and table_name = 'ff_tranship_vessels' and column_name in ('pod_eta', 'fpod_eta') order by 1;
-- 2. the check is there and validated (expect one row, convalidated true)
select conname, convalidated from pg_constraint where conname = 'ff_tranship_vessels_fpod_after_pod';
-- 3. RLS still on, and the audit trigger still fires on the table (expect true, 1)
select relrowsecurity from pg_class where oid = 'public.ff_tranship_vessels'::regclass;
select count(*) from pg_trigger where tgrelid = 'public.ff_tranship_vessels'::regclass and tgname = 'ff_tranship_vessels_audit';
-- 4. on a real RKS booking, inside this transaction only: a good row saves, a FPOD ETA before POD ETA is refused
do $$
declare s uuid; t uuid; ok boolean := false;
begin
  select f.id, f.tenant_id into s, t from public.ff_shipments f where public.is_rks_tenant(f.tenant_id) limit 1;
  if s is null then raise notice 'no RKS booking to try on'; return; end if;
  insert into public.ff_tranship_vessels (tenant_id, ff_shipment_id, seq, vessel_name, eta, etd, pod_eta, fpod_eta)
    values (t, s, 99, '0920 PROOF', date '2026-12-20', date '2026-12-21', date '2026-12-28', date '2026-12-30');
  raise notice 'good row saved (expect this line)';
  begin
    insert into public.ff_tranship_vessels (tenant_id, ff_shipment_id, seq, vessel_name, pod_eta, fpod_eta)
      values (t, s, 98, '0920 PROOF BAD', date '2026-12-28', date '2026-12-20');
  exception when check_violation then ok := true;
  end;
  raise notice 'FPOD ETA before POD ETA refused: % (expect true)', ok;
end $$;
-- 5. existing rows untouched apart from the two new empty columns (expect 0)
select count(*) from public.ff_tranship_vessels where (pod_eta is not null or fpod_eta is not null) and vessel_name not like '0920 PROOF%';
rollback;
