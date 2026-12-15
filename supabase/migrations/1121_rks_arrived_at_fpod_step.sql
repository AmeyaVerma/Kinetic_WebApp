-- 1121 (Part B, final decisions 14 Dec, Siddharth): a new lifecycle step "Arrived at FPOD" on every import booking whose FPOD differs from its POD.
-- "Every booking whose FPOD differs from its POD gets an 'Arrived at FPOD' step in the lifecycle, and detention is counted from that date."
--
-- 1. ff_fpod_differs(fpod, pod): true when FPOD is filled in and is not the same port name as POD (case and spaces ignored).
-- 2. A step imp_fpod_arrived, "Arrived at FPOD", kind tick, right after "Discharged at POD" (imp_discharged), on every import list
--    (each mode) of every company running the RKS freight rules (ff_rules_tenant: RKS, and Kinetic's freight side).
-- 3. ff_steps_raw (the one list every screen and count reads) leaves that step out when the booking's FPOD is empty or equals its POD,
--    so a booking with FPOD = POD keeps exactly the steps and counts it has today.
-- 4. The step counts of the bookings that now gain the step are recalculated (ff_recompute_lifecycle). No tick is added or removed.
-- Lifecycle steps master (Part E's screen) lists the new row like any other step.
-- How: ff_steps_raw is changed by swapping its one ORDER BY line in today's text; the file stops if the text is not as expected.
begin;

create or replace function public.ff_fpod_differs(p_fpod text, p_pod text) returns boolean
language sql immutable as $$
  select nullif(btrim(coalesce(p_fpod, '')), '') is not null and lower(btrim(p_fpod)) is distinct from lower(btrim(coalesce(p_pod, '')))
$$;
grant execute on function public.ff_fpod_differs(text, text) to authenticated, service_role;

do $$
declare d text := pg_get_functiondef('public.ff_steps_raw(uuid)'::regprocedure); n text;
  o text := 'order by st.seq';
begin
  if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then raise exception '1121: ff_steps_raw text not as expected'; end if;
  if position('imp_fpod_arrived' in d) > 0 then raise exception '1121: ff_steps_raw already knows imp_fpod_arrived'; end if;
  -- merge (15 Dec): Part E's 1184 adds an export "Arrived at FPOD" (exp_arrived_fpod); it shows on the same rule
  n := replace(d, o, 'and (coalesce(st.code, '''') not in (''imp_fpod_arrived'', ''exp_arrived_fpod'') or public.ff_fpod_differs(s.fpod, s.destination))
   ' || o);
  execute n;
end $$;
revoke all on function public.ff_steps_raw(uuid) from public, anon, authenticated;

alter table public.lifecycle_steps disable trigger zz_lifecycle_steps_changed;
alter table public.lifecycle_steps disable trigger aa_route_master_change;

insert into public.lifecycle_steps (tenant_id, direction, seq, name, is_closing, mode, code, num, kind, optional, doc_slots, invoicing, container_field, active)
select d.tenant_id, 'Import', d.seq + 1, 'Arrived at FPOD', false, d.mode, 'imp_fpod_arrived', null, 'tick', false, null, false, null, d.active
  from public.lifecycle_steps d
 where d.code = 'imp_discharged' and d.direction = 'Import' and public.ff_rules_tenant(d.tenant_id)
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = d.tenant_id and x.direction = 'Import'
                     and x.mode is not distinct from d.mode and x.code = 'imp_fpod_arrived');

-- the step's owner, where the master keeps one (copied from Discharged at POD)
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'lifecycle_steps' and column_name = 'owner_role') then
    execute $q$update public.lifecycle_steps n set owner_role = d.owner_role from public.lifecycle_steps d
               where n.code = 'imp_fpod_arrived' and n.owner_role is null and d.code = 'imp_discharged' and d.tenant_id = n.tenant_id
                 and d.direction = n.direction and d.mode is not distinct from n.mode$q$;
  end if;
end $$;

alter table public.lifecycle_steps enable trigger zz_lifecycle_steps_changed;
alter table public.lifecycle_steps enable trigger aa_route_master_change;

-- counts of the bookings that now show the step
do $$ declare r record; begin
  for r in select f.id from public.ff_shipments f
            where f.booking_type = 'Import' and f.deleted_at is null and public.ff_rules_tenant(f.tenant_id) and public.ff_fpod_differs(f.fpod, f.destination) loop
    perform public.ff_recompute_lifecycle(r.id);
  end loop;
end $$;
commit;
