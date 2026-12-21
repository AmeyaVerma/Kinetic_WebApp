-- 2420 (Ameya, 21 Dec 2026): "please make a card in the home page for Odex filing for import shipments, a step should be added in the
-- lifecycle as well. Make card for Shipments to be filed on odex, it should be 11 days prior POD eta and should be there till the
-- lifecycle step is clicked on."
--
-- A new required lifecycle step "Filed on Odex" (imp_odex_filing, kind tick, Documentation) on RKS's Sea FCL and Sea LCL import lists,
-- in phase 4 (Arrival) at seq 412: after "Job order sent to CFS" (405) and before "Arrival notice sent" (415).
-- It is a different step from imp_odex, which is now named "DO request raised" (phase 5).
-- The Home and Bookings card (src/lib/odexFiling.ts) lists a booking from 11 days before its ETA at POD until this step is ticked
-- or skipped. Every open RKS import re-counts its steps; closed, cancelled and deleted bookings keep their counts.
-- RKS only (tenant 1aca8f16); Kinetic and Fedrex get nothing. Running it twice changes nothing. Undo: 2420_undo.sql.
begin;

insert into public.lifecycle_steps (tenant_id, direction, mode, seq, phase, name, code, kind, optional, owner_role, active)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, 'Import', m.mode, 412, 4, 'Filed on Odex', 'imp_odex_filing', 'tick', false, 'Documentation', true
  from (values ('Sea FCL'), ('Sea LCL')) as m(mode)
 where exists (select 1 from public.tenants t where t.id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid)
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
                     and x.direction = 'Import' and x.mode = m.mode and x.code = 'imp_odex_filing');

-- every open RKS import re-counts its steps against the new list
do $$ declare r record; begin
  for r in select s.id from public.ff_shipments s
            where s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.booking_type = 'Import'
              and s.deleted_at is null and s.closed_at is null and not coalesce(s.lc_closed, false)
  loop perform public.ff_recompute_lifecycle(r.id); end loop;
end $$;

commit;
