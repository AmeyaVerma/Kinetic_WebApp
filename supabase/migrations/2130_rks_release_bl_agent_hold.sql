-- 2130 (Ameya, 19 Dec 2026): "also need a card in documents on how many release bls left to come/ shipment on hold by agent for
-- shipments which have arrived at pod, when we click on the card it should show the bookings, add an lifecycle option for shipment
-- on hold by agent, i think release bl received is alresdy there".
--
-- 1) A new optional lifecycle step "Shipment on hold by agent (optional)" (imp_agent_hold, kind tick, Documentation) on RKS's Sea FCL
--    and Sea LCL import lists, at seq 76, right after "Release BL received (optional)" (imp_obl_received, seq 75, SQL 1590/1990).
--    Optional, so no booking's step count or next step changes. The tick's note keeps why the agent is holding it.
--    The hold ends when the step is unticked, or once "Release BL received", "DO received" or "DO release to CHA" is ticked
--    (the same steps that clear a booking off BL pending).
-- 2) rks_release_hold(): the arrived imports that still wait on their release BL, with the agent hold flag. Read by the Home card and
--    by Bookings > "Release BL / on hold". Same company scoping and page boxes as rks_bl_pending (1590). No sell, rebate or profit.
--    Arrived = "Port in" (imp_discharged) or "Arrived at FPOD" ticked, the DSR's actual arrival filled in, or ETA POD today or earlier
--    (the BL pending list's own rule).
-- RKS only (tenant 1aca8f16); Kinetic and Fedrex have no such step. Undo: 2130_undo.sql.
begin;

-- 1) the step
insert into public.lifecycle_steps (tenant_id, direction, mode, seq, name, code, kind, optional, owner_role, active)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, 'Import', m.mode, 76, 'Shipment on hold by agent (optional)', 'imp_agent_hold', 'tick', true, 'Documentation', true
  from (values ('Sea FCL'), ('Sea LCL')) as m(mode)
 where exists (select 1 from public.tenants t where t.id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid)
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
                     and x.direction = 'Import' and x.mode = m.mode and x.code = 'imp_agent_hold');

-- 2) the list
create or replace function public.rks_release_hold()
returns table(ff_id uuid, ref text, customer text, hbl_no text, mbl_no text, bl_choice text, eta_pod date, arrived_on date,
              days_since_arrival integer, agent_hold boolean, hold_since date, hold_note text, hold_by text, status text)
language sql stable security definer set search_path to 'public' as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as d),
  tk as (
    select t.ff_shipment_id, st.code, min(t.done_on) as first_on, max(t.done_on) as last_on
      from public.ff_lifecycle_ticks t
      join public.lifecycle_steps st on st.id = t.step_id
     where t.tenant_id = public.auth_tenant_id() and t.unticked_at is null and not t.skipped
       and st.code in ('imp_discharged', 'imp_fpod_arrived', 'imp_obl_received', 'imp_do_received', 'imp_do_release_cha', 'imp_agent_hold')
     group by 1, 2
  ),
  b as (
    select s.id, s.ref, coalesce(nullif(btrim(s.customer_name), ''), '') as customer,
           nullif(btrim(coalesce(s.hbl_no, '')), '') as hbl_no, nullif(btrim(coalesce(s.mbl_no, '')), '') as mbl_no,
           coalesce(public.rks_ist_date(s.pod_eta), public.rks_ist_date(s.eta)) as eta_pod, s.dsr_actual_arrival
      from public.ff_shipments s
     where s.tenant_id = public.auth_tenant_id()
       and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false)
       and coalesce(s.workflow_status, '') <> 'Cancelled'
       and not coalesce(s.lc_closed, false) and s.closed_at is null
       and s.booking_type = 'Import'
       and coalesce(s.mode, '') like 'Sea%'
       and public.acc_gate_any(array['bookings.list.view', 'rb.overview.view', 'rb.shipment.view', 'tracker.page.view'], public.auth_role() = 'admin')
  ),
  x as (
    select b.*,
           (select d.choice from public.ff_step_dates d where d.ff_shipment_id = b.id and d.step_code = 'imp_obl_received') as bl_choice,
           least((select min(k.first_on) from tk k where k.ff_shipment_id = b.id and k.code in ('imp_discharged', 'imp_fpod_arrived')),
                 b.dsr_actual_arrival,
                 case when b.eta_pod <= (select d from today) then b.eta_pod end) as arrived_on,
           exists (select 1 from tk k where k.ff_shipment_id = b.id and k.code in ('imp_obl_received', 'imp_do_received', 'imp_do_release_cha')) as done,
           (select h.done_on from public.ff_lifecycle_ticks h join public.lifecycle_steps hs on hs.id = h.step_id
             where h.ff_shipment_id = b.id and hs.code = 'imp_agent_hold' and h.unticked_at is null and not h.skipped
             order by h.ticked_at desc limit 1) as hold_since,
           (select nullif(btrim(coalesce(h.note, '')), '') from public.ff_lifecycle_ticks h join public.lifecycle_steps hs on hs.id = h.step_id
             where h.ff_shipment_id = b.id and hs.code = 'imp_agent_hold' and h.unticked_at is null and not h.skipped
             order by h.ticked_at desc limit 1) as hold_note,
           (select h.ticked_by_name from public.ff_lifecycle_ticks h join public.lifecycle_steps hs on hs.id = h.step_id
             where h.ff_shipment_id = b.id and hs.code = 'imp_agent_hold' and h.unticked_at is null and not h.skipped
             order by h.ticked_at desc limit 1) as hold_by
      from b
  )
  select x.id, x.ref, x.customer, x.hbl_no, x.mbl_no, x.bl_choice, x.eta_pod, x.arrived_on,
         greatest(0, (select d from today) - x.arrived_on)::int,
         x.hold_since is not null, x.hold_since, x.hold_note, x.hold_by,
         case when x.hold_since is not null then 'On hold by agent' else 'Release BL to come' end
    from x
   where x.arrived_on is not null and not x.done
   order by (x.hold_since is not null) desc, x.arrived_on, x.ref
$$;
revoke all on function public.rks_release_hold() from public, anon;
grant execute on function public.rks_release_hold() to authenticated, service_role;

commit;
