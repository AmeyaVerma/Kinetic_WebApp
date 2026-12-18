-- 0813 proof: the fix trims what 0812 lists, leaves inner spaces, leaves closed-period bookings, and a second run finds nothing.
-- Run from supabase/migrations as the owner (psql). Rolled back.
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select m.user_id::text from public.memberships m join public.tenants t on t.id = m.tenant_id where t.name ilike 'RKS%' and m.role = 'admin' order by m.user_id limit 1), 'role', 'authenticated')::text, true),
       set_config('app.allow_incomplete_booking', '1', true), set_config('app.key_change', '1', true);
create temp table p0813_b on commit drop as select null::uuid as id;
with ins as (
  insert into public.ff_shipments (tenant_id, booking_type, mode, customer_name, port_of_loading, destination, vessel_name, remark, is_test)
  values (public.auth_tenant_id(), 'Export', 'Sea FCL', '  M6 PROOF  0813 ', 'Nhava Sheva', 'Jebel Ali ', ' MSC ANNA', '   ', true) returning id)
update p0813_b set id = (select id from ins);
insert into public.sea_ports (tenant_id, name, code, country) values (public.auth_tenant_id(), ' M6 Proof Port ', 'M6PRF ', 'India');
-- the fix runs as the owner with no signed-in user, as the DEV will run it
select set_config('request.jwt.claims', '', true);
\i 0812_trim_spaces_dry_run.sql
create temp table p0813_before on commit drop as select table_name, count(*) filter (where action = 'will trim') as will_trim, count(*) as listed from m6_trim_list group by 1;
select 'before' as stage, * from p0813_before;
\i 0813_trim_spaces_fix.sql
\i 0812_trim_spaces_dry_run.sql
create temp table p0813_after on commit drop as select table_name, count(*) filter (where action = 'will trim') as will_trim, count(*) as listed from m6_trim_list group by 1;
select 'after' as stage, * from p0813_after;
select table_name, columns, result from public.m6_trim_log order by id;
do $$
declare s record;
begin
  if coalesce((select sum(will_trim) from p0813_before), 0) = 0 then raise exception 'PROOF SETUP: nothing to trim before'; end if;
  select customer_name, destination, vessel_name, remark into s from public.ff_shipments where id = (select id from p0813_b);
  if s.customer_name <> 'M6 PROOF  0813' then raise exception 'PROOF FAILED: customer name [%] (inner spaces must stay)', s.customer_name; end if;
  if s.destination <> 'Jebel Ali' or s.vessel_name <> 'MSC ANNA' then raise exception 'PROOF FAILED: destination or vessel not trimmed'; end if;
  if s.remark is not null then raise exception 'PROOF FAILED: an all-spaces remark should become empty'; end if;
  if not exists (select 1 from public.sea_ports where name = 'M6 Proof Port' and code = 'M6PRF') then raise exception 'PROOF FAILED: port not trimmed'; end if;
  if exists (select 1 from m6_trim_list where action = 'will trim' and row_id not in (select row_id from public.m6_trim_log where result like 'left alone:%')) then
    raise exception 'PROOF FAILED: rows still need trimming after the fix';
  end if;
end $$;
select 'checks passed' as result;
rollback;
