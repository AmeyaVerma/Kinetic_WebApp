-- 4095: a CFS only on a Nhava Sheva booking, RKS and Kinetic freight. On a LOCAL copy with 4095; everything rolls back.
begin;
\ir ../payments/people.sql
insert into k_ select c || '_f', (select f.id from public.ff_shipments f where f.tenant_id = pg_temp.co(c) and f.booking_type = 'Import' and f.deleted_at is null and f.closed_at is null and not coalesce(f.on_hold, false) and f.fpod ~* 'nhava' order by f.ref limit 1)
  from unnest(array['rks', 'kinetic']) c;
do $n$ begin if exists (select 1 from k_ where id is null) then raise exception 'FAIL nothing to test on'; end if; end $n$;
select pg_temp.eq('no CFS is left at another port', (select count(*) from public.ff_shipments f join public.tenants t on t.id = f.tenant_id and t.company_kind in ('rks', 'kinetic')
  where f.cfs_id is not null and not public._needs_job_order(f.fpod, f.destination) and not coalesce(f.is_test, false)), 0::bigint);
do $t$ declare c text; i uuid; v uuid; begin
  foreach c in array array['rks', 'kinetic'] loop
    i := pg_temp.id(c || '_f'); select f.cfs_id into v from public.ff_shipments f where f.tenant_id = pg_temp.co(c) and f.cfs_id is not null limit 1;
    perform pg_temp.be('chi', c);
    update public.ff_shipments set cfs_id = null, cfs_name = null where id = i;
    update public.ff_shipments set cfs_id = v, cfs_name = 'TEST CFS' where id = i;
    perform pg_temp.back(); perform pg_temp.eq(c || ' Nhava Sheva: chosen', (select cfs_name from public.ff_shipments where id = i), 'TEST CFS'::text);
    perform pg_temp.be('sid', c); update public.ff_shipments set fpod = 'ICD TUMB', fpod_port_id = null where id = i;
    perform pg_temp.back(); perform pg_temp.yes(c || ' moved to the ICD: taken off', (select cfs_id is null and cfs_name is null from public.ff_shipments where id = i));
    perform pg_temp.be('chi', c);
    perform pg_temp.no(format('update public.ff_shipments set cfs_name = ''TEST CFS'' where id = %L', i), 'only on a Nhava Sheva booking');
    perform pg_temp.no(format('update public.ff_shipments set cfs_id = %L where id = %L', v, i), 'only on a Nhava Sheva booking');
    update public.ff_shipments set remark = 'TEST other fields still save' where id = i;
    perform pg_temp.back(); perform pg_temp.eq(c || ' other fields save', (select remark from public.ff_shipments where id = i), 'TEST other fields still save'::text);
  end loop;
end $t$;
rollback;
