-- Phase 3: Tracker (REQ-148, 149, 047, 015).
--   * tracker_view: one row per Kinetic booking and per RKS freight shipment with
--     the stage, next action, last update and flags computed in SQL, so the
--     screen can filter, count and page on the server instead of loading rows.
--     security_invoker: the caller's own row-level security applies.
--   * saved_filters: a person's named filters and column choices per screen.

create index if not exists audit_log_record_idx on public.audit_log (record_id, changed_at desc);
create index if not exists booking_milestones_booking_idx on public.booking_milestones (booking_id);

-- Stage of a booking from its milestones; the same ladder as src/lib/milestones.ts.
create or replace function public.booking_stage(p_booking uuid, p_direction text, p_cancelled boolean, p_voided boolean)
returns text language sql stable set search_path to 'public' as $$
  select case
    when coalesce(p_voided, false) then 'Void'
    when coalesce(p_cancelled, false) then 'Cancelled'
    else coalesce((
      select l.status
        from (values
          ('Export', 1, 'container_picked_up', 'Container allocated'),
          ('Export', 2, 'gate_in', 'Documentation'),
          ('Export', 3, 'bl_draft_sent', 'Awaiting BL approval'),
          ('Export', 4, 'bl_draft_approved', 'Ready to sail'),
          ('Export', 5, 'vessel_sailed', 'Sailed'),
          ('Export', 6, 'eta_destination', 'Arrived'),
          ('Export', 7, 'tdr_sent', 'Under clearance'),
          ('Export', 8, 'payment_received', 'Delivered'),
          ('Export', 9, 'tax_invoice_sent', 'Financial closure'),
          ('Export', 10, 'surrender_released', 'Closed'),
          ('Import', 1, 'prealert_can_received', 'Arrived'),
          ('Import', 2, 'igm_filing', 'Under clearance'),
          ('Import', 3, 'payment_confirmed', 'Delivered'),
          ('Import', 4, 'do_shared', 'Financial closure'),
          ('Import', 5, 'documents_received', 'Closed')
        ) as l(direction, ord, key, status)
        join public.booking_milestones m on m.key = l.key and m.completed_at is not null and m.booking_id = p_booking
       where l.direction = p_direction
       order by l.ord desc limit 1
    ), 'Booked')
  end
$$;

-- First milestone not yet completed, in the booking's sequence.
create or replace function public.booking_next_action(p_booking uuid, p_direction text, p_cancelled boolean, p_voided boolean)
returns text language sql stable set search_path to 'public' as $$
  select case when coalesce(p_voided, false) or coalesce(p_cancelled, false) then null else (
    select l.label
      from (values
        ('Export', 1, 'cro_released', 'CRO released'),
        ('Export', 2, 'container_picked_up', 'Container picked up'),
        ('Export', 3, 'form13_released', 'Form 13 released'),
        ('Export', 4, 'gate_in', 'Containers gate-in'),
        ('Export', 5, 'first_print_received', '1st print received'),
        ('Export', 6, 'docs_checked', 'Docs checked vs BL draft'),
        ('Export', 7, 'bl_draft_sent', 'BL draft sent'),
        ('Export', 8, 'bl_draft_approved', 'BL draft approved'),
        ('Export', 9, 'vessel_sailed', 'Vessel sailed'),
        ('Export', 10, 'sob_sent', 'SOB sent'),
        ('Export', 11, 'eta_destination', 'ETA destination'),
        ('Export', 12, 'tdr_sent', 'TDR sent to POD agent'),
        ('Export', 13, 'invoice_shared', 'Invoice shared'),
        ('Export', 14, 'payment_received', 'Payment received'),
        ('Export', 15, 'tax_invoice_sent', 'Tax invoice sent'),
        ('Export', 16, 'original_bl_released', 'Original BL released'),
        ('Export', 17, 'documents_received', 'Documents received'),
        ('Export', 18, 'surrender_released', 'Surrender / seaway released'),
        ('Import', 1, 'prealert_can_received', 'Pre-alert / CAN received'),
        ('Import', 2, 'igm_filing', 'IGM filing'),
        ('Import', 3, 'job_order_cfs', 'Job order to CFS'),
        ('Import', 4, 'igm_details_to_customer', 'IGM details to customer'),
        ('Import', 5, 'invoice_to_customer', 'Invoice to customer'),
        ('Import', 6, 'payment_confirmed', 'Payment confirmed'),
        ('Import', 7, 'do_shared', 'Delivery Order shared'),
        ('Import', 8, 'documents_received', 'Documents received'),
        ('Import', 9, 'detention_end', 'Detention / free-time end tracked')
      ) as l(direction, ord, key, label)
     where l.direction = p_direction
       and not exists (select 1 from public.booking_milestones m
                        where m.booking_id = p_booking and m.key = l.key and m.completed_at is not null)
     order by l.ord limit 1
  ) end
$$;

create or replace view public.tracker_view with (security_invoker = true) as
select
  b.tenant_id,
  'booking'::text as kind,
  b.id,
  b.booking_ref as ref,
  b.booking_party_name as customer,
  b.direction as mode_or_direction,
  b.pol,
  b.pod,
  nullif(concat_ws(' ', b.vessel_name, b.voyage_no), '') as carrier,
  nullif(array_to_string(b.container_nos, ', '), '') as cargo_ref,
  b.etd,
  b.eta,
  public.booking_stage(b.id, b.direction, b.cancelled, b.voided) as stage,
  public.booking_next_action(b.id, b.direction, b.cancelled, b.voided) as next_action,
  la.changed_at as last_update_at,
  la.actor_name as last_update_by,
  coalesce(b.cancelled, false) as cancelled,
  coalesce(b.voided, false) as voided,
  (not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and exists (
     select 1 from unnest(array[b.planned_si_cutoff, b.planned_vgm_cutoff, b.planned_cy_cutoff]) c
      where c is not null and c between now() and now() + interval '3 days')) as flag_cutoff,
  (b.direction = 'Import' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
     and b.free_days_dest is not null
     and (coalesce(b.arrival_date, b.eta::date) + b.free_days_dest) between current_date and current_date + 3) as flag_free_days,
  false as flag_credit_hold,
  lower(concat_ws(' ', b.booking_ref, b.booking_party_name, b.pol, b.pod, b.vessel_name, b.voyage_no, b.hbl_no, b.mbl_no,
        array_to_string(b.container_nos, ' '),
        (select string_agg(x.bl_number || ' ' || coalesce(x.mbl_number, ''), ' ') from public.bls x where x.booking_id = b.id))) as search_text,
  b.created_at
from public.bookings b
left join lateral (
  select a.changed_at, p.name as actor_name
    from public.audit_log a left join public.profiles p on p.id = a.actor_id
   where a.record_id = b.id order by a.changed_at desc limit 1
) la on true
union all
select
  f.tenant_id,
  'ff'::text,
  f.id,
  f.ref,
  f.customer_name,
  f.mode,
  f.origin,
  f.destination,
  nullif(coalesce(f.carrier_name, concat_ws(' ', f.airline, f.flight_no)), ''),
  nullif(coalesce(f.awb_no, f.lr_number, f.number_of_containers), ''),
  f.etd,
  f.eta,
  case when f.workflow_status = 'Cancelled' then 'Cancelled' else f.stage end,
  case when f.workflow_status = 'Cancelled' or f.stage = 'Closed' then null else
    (select s.name from (values (1,'Booking'),(2,'Carrier & Pickup'),(3,'Documentation'),(4,'Export & Transit'),(5,'Arrival & Delivery'),(6,'Financial Close'),(7,'Closed')) s(ord, name)
      where s.ord = (select s2.ord + 1 from (values (1,'Booking'),(2,'Carrier & Pickup'),(3,'Documentation'),(4,'Export & Transit'),(5,'Arrival & Delivery'),(6,'Financial Close'),(7,'Closed')) s2(ord, name) where s2.name = f.stage)) end,
  la.changed_at,
  la.actor_name,
  coalesce(f.workflow_status = 'Cancelled', false),
  false,
  false,
  false,
  coalesce(f.credit_hold, false),
  lower(concat_ws(' ', f.ref, f.customer_name, f.origin, f.destination, f.carrier_name, f.mbl_no, f.awb_no, f.lr_number, f.vessel_name, f.voyage_no)),
  f.created_at
from public.ff_shipments f
left join lateral (
  select a.changed_at, p.name as actor_name
    from public.audit_log a left join public.profiles p on p.id = a.actor_id
   where a.record_id = f.id order by a.changed_at desc limit 1
) la on true;

grant select on public.tracker_view to authenticated;

-- Saved filters and column choices, per person, company and screen.
create table if not exists public.saved_filters (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid(),
  tenant_id  uuid not null default public.auth_tenant_id(),
  screen     text not null,
  name       text not null check (length(trim(name)) between 1 and 60),
  config     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, tenant_id, screen, name)
);
alter table public.saved_filters enable row level security;

drop policy if exists "own saved filters" on public.saved_filters;
create policy "own saved filters" on public.saved_filters
  for all to authenticated
  using (user_id = auth.uid() and tenant_id = public.auth_tenant_id())
  with check (user_id = auth.uid() and tenant_id = public.auth_tenant_id());
