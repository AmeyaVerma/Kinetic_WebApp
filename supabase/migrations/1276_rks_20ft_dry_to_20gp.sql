-- 1276 (17 Dec): RKS containers, agent rates and booking drafts that say "20 ft dry" now say "20GP".
-- "20 ft dry" is Kinetic Line's container type, not RKS's. Every member can read every company's container types, and the
-- RKS New booking picker did not keep to the company's own list, so it was picked on four RKS bookings (RKSF2627000054,
-- 0055, 0056, 0058: 22 containers and 4 agent rate lines). Saved RKS drafts are covered too (none had it on 17 Dec). Same ISO code (22G1) as RKS's 20GP.
-- The app change in the same branch keeps the pickers to the company's own types. Kinetic's own "20 ft dry" is not touched.
-- Every changed row is kept in public._fix_1276 so 1276_undo.sql can put it back.
begin;

create table if not exists public._fix_1276 (tbl text not null, row_id uuid not null, old_value text, old_payload jsonb, primary key (tbl, row_id));
alter table public._fix_1276 enable row level security; -- no policies: only the database owner reads it

do $$
declare
  v_rks uuid := (select id from public.tenants where name = 'RKS Global Logistics');
  v_clash int;
begin
  if v_rks is null then raise exception 'RKS tenant not found'; end if;
  if not exists (select 1 from public.container_types where tenant_id = v_rks and name = '20GP' and active) then
    raise exception 'RKS has no active 20GP container type';
  end if;
  -- a booking that already has a 20GP rate line next to a "20 ft dry" one needs a person to merge them
  select count(*) into v_clash from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
   where s.tenant_id = v_rks and r.container_type = '20 ft dry'
     and exists (select 1 from public.ff_agent_rates r2 where r2.ff_shipment_id = r.ff_shipment_id and r2.container_type = '20GP');
  if v_clash > 0 then raise exception '% booking(s) have both a 20GP and a "20 ft dry" agent rate line; merge them by hand first', v_clash; end if;

  insert into public._fix_1276 (tbl, row_id, old_value)
  select 'ff_containers', c.id, c.size_type from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id
   where s.tenant_id = v_rks and c.size_type = '20 ft dry' on conflict do nothing;
  insert into public._fix_1276 (tbl, row_id, old_value)
  select 'ff_agent_rates', r.id, r.container_type from public.ff_agent_rates r join public.ff_shipments s on s.id = r.ff_shipment_id
   where s.tenant_id = v_rks and r.container_type = '20 ft dry' on conflict do nothing;
  insert into public._fix_1276 (tbl, row_id, old_payload)
  select 'rks_booking_drafts', d.id, d.payload from public.rks_booking_drafts d
   where d.tenant_id = v_rks and d.payload::text like '%"20 ft dry"%' on conflict do nothing;

  update public.ff_containers c set size_type = '20GP'
    from public.ff_shipments s where s.id = c.ff_shipment_id and s.tenant_id = v_rks and c.size_type = '20 ft dry';
  update public.ff_agent_rates r set container_type = '20GP'
    from public.ff_shipments s where s.id = r.ff_shipment_id and s.tenant_id = v_rks and r.container_type = '20 ft dry';
  update public.rks_booking_drafts set payload = replace(payload::text, '"20 ft dry"', '"20GP"')::jsonb
   where tenant_id = v_rks and payload::text like '%"20 ft dry"%';
end $$;

commit;
