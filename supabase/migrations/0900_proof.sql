-- Rolled-back proof for 0900: the import Port in step is switched off, nothing else in the master changes, and the import
-- bookings' totals drop by one where Port in was a counted, unticked step. Ends in ROLLBACK, so nothing stays.
begin;
create temp table p0900 (phase text, what text, n bigint) on commit drop;
insert into p0900
  select 'before', 'active imp_port_in steps (RKS)', count(*) from public.lifecycle_steps where code = 'imp_port_in' and public.is_rks_tenant(tenant_id) and active
  union all select 'before', 'active steps, all codes (RKS)', count(*) from public.lifecycle_steps where public.is_rks_tenant(tenant_id) and active
  union all select 'before', 'sum lc_total of RKS imports', coalesce(sum(lc_total), 0) from public.ff_shipments where public.is_rks_tenant(tenant_id) and booking_type = 'Import' and deleted_at is null
  union all select 'before', 'ticks on imp_port_in', count(*) from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where s.code = 'imp_port_in';

\i 0900_import_no_port_in_step.sql

insert into p0900
  select 'after', 'active imp_port_in steps (RKS)', count(*) from public.lifecycle_steps where code = 'imp_port_in' and public.is_rks_tenant(tenant_id) and active
  union all select 'after', 'active steps, all codes (RKS)', count(*) from public.lifecycle_steps where public.is_rks_tenant(tenant_id) and active
  union all select 'after', 'sum lc_total of RKS imports', coalesce(sum(lc_total), 0) from public.ff_shipments where public.is_rks_tenant(tenant_id) and booking_type = 'Import' and deleted_at is null
  union all select 'after', 'ticks on imp_port_in', count(*) from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where s.code = 'imp_port_in';

-- checks: no active Port in step left; only Port in rows were switched off; no tick was removed
do $$
declare b_all bigint; a_all bigint; b_pi bigint; a_pi bigint; b_t bigint; a_t bigint;
begin
  select n into b_all from p0900 where phase = 'before' and what like 'active steps%';
  select n into a_all from p0900 where phase = 'after' and what like 'active steps%';
  select n into b_pi from p0900 where phase = 'before' and what like 'active imp_port_in%';
  select n into a_pi from p0900 where phase = 'after' and what like 'active imp_port_in%';
  select n into b_t from p0900 where phase = 'before' and what like 'ticks%';
  select n into a_t from p0900 where phase = 'after' and what like 'ticks%';
  if a_pi <> 0 then raise exception 'FAIL: % active Port in steps left', a_pi; end if;
  if b_all - a_all <> b_pi then raise exception 'FAIL: % steps switched off, expected %', b_all - a_all, b_pi; end if;
  if a_t <> b_t then raise exception 'FAIL: ticks changed'; end if;
end $$;
select phase, what, n from p0900 order by what, phase desc;
rollback;
