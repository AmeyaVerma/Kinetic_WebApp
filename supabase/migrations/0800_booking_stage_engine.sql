-- 0800 (M6 items 40, 53, 152): ONE database function for a booking's stage, "On the water" and the DSR status.
-- WRITTEN AND PROVED (0800_proof.sql), NOT APPLIED to live. Files only; a DEV runs them.
--
-- rks_booking_stages(p_ids uuid[] default null) gives, for each booking the caller may read (the same test as ff_shipments_read,
-- 0831), where it stands. The Bookings list, Home, the booking page, the Tracker and the DSR all read it (screens fall back to
-- their own rule until this is applied). It never reads or returns a money column, and it reads named columns only.
--
-- How the stage is worked out (0 Booked, 1 Sailed, 2 On the water, 3 Arrived, 4 Delivered):
--   1. Lifecycle ticks are facts. A ticked step (not skipped, not unticked, on the booking's own direction) moves the stage, using the
--      same step map as the booking page's stage strip (useBookingSteps STAGE_OF), so the page and the lists agree.
--   2. Container dates that have happened (on or before today, India date) count as well: an export container's sailed date = Sailed;
--      an import container discharged / port in / port out / CFS in = Arrived, CFS out / empty dropped = Delivered.
--   3. Dates: an IMPORT whose ETD (POL ETD, else ETD, else the ETD step date) has passed and that nobody has marked yet is
--      "On the water" BY DATE (by_date = true). The far-side agent sails it, so the date is the best fact RKS has.
--      An EXPORT never moves by ETD alone: RKS loads it, so "ETD passed, not sailed" stays Booked and is a warning (0804).
--      An export that has sailed and whose POD ETA has passed reads Arrived (an export has no arrival step).
--   4. Closed (lc_closed or closed_at) = Delivered. Cancelled and On hold change the status word, not the stage.
-- Status word (the DSR's Status and the list chip): Cancelled, On hold, Closed, Delivered, Arrived, On the water, Sailed, Booked.
-- Chip kind (the list colour): hold, delivered, customs, arrived, transit, booked. "At customs" is kept for a booking whose last step
-- is a customs step while it is Booked (export) or Arrived (import), as the list showed before.
-- Flags for warnings (0804): etd_passed_not_sailed (no sailing FACT, ETD before today, any direction) and eta_passed_not_arrived
-- (imports, ETA before today, not yet Arrived).
-- Also replaces rks_in_transit() (0547, Home "On the water") with a read of this function, so every "On the water" count agrees.
-- Rollback: drop function public.rks_booking_stage(uuid); drop function public.rks_booking_stages(uuid[]); drop function public.rks_ist_date(timestamptz); re-run 0547's rks_in_transit.

-- pol_etd / pod_eta (0159) and etd / eta are timestamptz on ff_shipments; this gives the India calendar day of one.
create or replace function public.rks_ist_date(p timestamptz) returns date
language sql immutable set search_path = public as $$ select (p at time zone 'Asia/Kolkata')::date $$;
grant execute on function public.rks_ist_date(timestamptz) to authenticated;

create or replace function public.rks_booking_stages(p_ids uuid[] default null)
returns table (
  ff_id uuid, stage_no integer, stage text, status text, chip text, chip_label text,
  on_water boolean, by_date boolean, etd date, eta date, sailed_on date, arrived_on date,
  etd_passed_not_sailed boolean, eta_passed_not_arrived boolean, is_test boolean, is_child boolean)
language sql stable security definer set search_path = public
as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as d),
  b as (
    select s.id, s.booking_type, s.workflow_status, coalesce(s.on_hold, false) as on_hold,
           (coalesce(s.lc_closed, false) or s.closed_at is not null) as closed,
           coalesce(public.rks_ist_date(s.pol_etd), public.rks_ist_date(s.etd),
                    (select d.step_date from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code in ('exp_etd_vessel', 'imp_on_board') order by d.step_date limit 1)) as etd,
           coalesce(public.rks_ist_date(s.pod_eta), public.rks_ist_date(s.eta)) as eta,
           coalesce(s.lc_stage, '') as lc_stage, coalesce(s.is_test, false) as is_test, s.parent_id is not null as is_child
      from public.ff_shipments s
     where s.tenant_id = public.auth_tenant_id()
       and s.deleted_at is null
       and (p_ids is null or s.id = any(p_ids))
       and public.acc_gate_any(array['bookings.list.view','rb.overview.view','rb.shipment.view','tracker.page.view',
             'detention.page.view','acc.invoices.view','rb.invoicing.view','agents.profile.view','agents.reports.view',
             'cust.shipments.view','cust.profile.view','dsr.import.view','dsr.export.view','dsr.sheets.view'],
             public.can_read_ff())
  ),
  step_map (code, n) as (values
    ('imp_on_board', 1), ('imp_pol_eta', 2), ('imp_job_order', 2), ('imp_odex', 2), ('imp_arrival_notice', 2), ('imp_do_received', 2),
    ('imp_discharged', 3), ('imp_do_release_cha', 3), ('imp_port_in', 3), ('imp_port_out', 3), ('imp_cfs_in', 3),
    ('imp_cfs_out', 4), ('imp_empty_drop', 4), ('imp_close', 4),
    ('exp_sailed', 1), ('exp_bl_released', 2), ('exp_pre_alert', 2), ('exp_close', 4)),
  tk as (
    select t.ff_shipment_id as id, max(m.n) as n,
           min(t.done_on) filter (where m.n >= 1) as sailed_on,
           min(t.done_on) filter (where m.n >= 3) as arrived_on
      from public.ff_lifecycle_ticks t
      join b on b.id = t.ff_shipment_id
      join public.lifecycle_steps ls on ls.id = t.step_id
      join step_map m on m.code = ls.code
     where t.unticked_at is null and not coalesce(t.skipped, false)
       and t.direction is not distinct from b.booking_type
     group by t.ff_shipment_id
  ),
  ct as (
    select c.ff_shipment_id as id,
           min(c.sailed_on) filter (where c.sailed_on <= (select d from today)) as sailed_on,
           min(least(c.discharged_on, c.port_in_on, c.port_out_on, c.cfs_in_on))
             filter (where least(c.discharged_on, c.port_in_on, c.port_out_on, c.cfs_in_on) <= (select d from today)) as arrived_on,
           min(least(c.cfs_out_on, c.empty_dropoff_on))
             filter (where least(c.cfs_out_on, c.empty_dropoff_on) <= (select d from today)) as done_on
      from public.ff_containers c
      join b on b.id = c.ff_shipment_id
     group by c.ff_shipment_id
  ),
  facts as (
    select b.*,
           greatest(coalesce(tk.n, 0),
                    case when b.booking_type = 'Export' and ct.sailed_on is not null then 1
                         when b.booking_type = 'Import' and ct.done_on is not null then 4
                         when b.booking_type = 'Import' and ct.arrived_on is not null then 3
                         else 0 end) as fact_n,
           least(tk.sailed_on, case when b.booking_type = 'Export' then ct.sailed_on end) as sailed_on,
           least(tk.arrived_on, case when b.booking_type = 'Import' then least(ct.arrived_on, ct.done_on) end) as arrived_on
      from b left join tk on tk.id = b.id left join ct on ct.id = b.id
  ),
  staged as (
    select f.*,
           case
             when f.closed then 4
             when f.booking_type = 'Export' and f.fact_n between 1 and 2 and f.eta is not null and f.eta <= (select d from today) then 3
             when f.booking_type = 'Import' and f.fact_n = 0 and f.etd is not null and f.etd <= (select d from today) then 2
             else f.fact_n
           end as n,
           (not f.closed and f.booking_type = 'Import' and f.fact_n = 0 and f.etd is not null and f.etd <= (select d from today)) as by_date
      from facts f
  )
  select x.id,
         x.n,
         (array['Booked', 'Sailed', 'On the water', 'Arrived', 'Delivered'])[x.n + 1],
         case when x.workflow_status = 'Cancelled' then 'Cancelled'
              when x.on_hold then 'On hold'
              when x.closed then 'Closed'
              else (array['Booked', 'Sailed', 'On the water', 'Arrived', 'Delivered'])[x.n + 1] end,
         case when x.on_hold then 'hold'
              when x.closed or x.n = 4 then 'delivered'
              when x.n in (0, 3) and x.lc_stage ~* '(customs|bill of entry|shipping bill|leo|out of charge|examination)' then 'customs'
              when x.n = 3 then 'arrived'
              when x.n in (1, 2) then 'transit'
              else 'booked' end,
         case when x.on_hold then 'On hold'
              when x.closed then 'Closed'
              when x.n = 4 then 'Delivered'
              when x.n in (0, 3) and x.lc_stage ~* '(customs|bill of entry|shipping bill|leo|out of charge|examination)' then 'At customs'
              when x.n = 3 then 'Arrived'
              when x.n in (1, 2) then 'On the water'
              else 'Booked' end,
         (x.n in (1, 2) and not x.closed and x.workflow_status is distinct from 'Cancelled'),
         x.by_date,
         x.etd, x.eta, x.sailed_on, x.arrived_on,
         (not x.closed and x.workflow_status is distinct from 'Cancelled' and x.fact_n < 1 and x.etd is not null and x.etd < (select d from today)),
         (not x.closed and x.workflow_status is distinct from 'Cancelled' and x.booking_type = 'Import' and x.fact_n < 3 and x.eta is not null and x.eta < (select d from today)),
         x.is_test, x.is_child
    from staged x
$$;
revoke all on function public.rks_booking_stages(uuid[]) from public, anon;
grant execute on function public.rks_booking_stages(uuid[]) to authenticated;

-- one booking (the booking page)
create or replace function public.rks_booking_stage(p_id uuid)
returns table (
  ff_id uuid, stage_no integer, stage text, status text, chip text, chip_label text,
  on_water boolean, by_date boolean, etd date, eta date, sailed_on date, arrived_on date,
  etd_passed_not_sailed boolean, eta_passed_not_arrived boolean, is_test boolean, is_child boolean)
language sql stable security invoker set search_path = public
as $$ select * from public.rks_booking_stages(array[p_id]) $$;
revoke all on function public.rks_booking_stage(uuid) from public, anon;
grant execute on function public.rks_booking_stage(uuid) to authenticated;

-- Home "On the water" (0547) now counts from the engine: live (not test, not a child HBL), on the water, RKS only.
create or replace function public.rks_in_transit() returns table (ff_id uuid)
language sql stable security invoker set search_path to 'public' as $$
  select s.ff_id from public.rks_booking_stages(null) s
   where public._rks_ok() and s.on_water and not s.is_test and not s.is_child;
$$;
revoke all on function public.rks_in_transit() from public, anon;
grant execute on function public.rks_in_transit() to authenticated;
