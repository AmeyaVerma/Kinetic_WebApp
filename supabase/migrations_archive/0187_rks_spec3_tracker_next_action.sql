-- 0187 Spec v3 Phases 3 and 4: the Tracker reads Next action from the booking's own lifecycle (lc_next, lowest step not done),
-- and a booking is searchable by its Agent booking no. and HBL no. Only the RKS (ff) branch changes; the Kinetic branch is unchanged.
create or replace view public.tracker_view with (security_invoker = true) as
 SELECT b.tenant_id,
    'booking'::text AS kind,
    b.id,
    b.booking_ref AS ref,
    b.booking_party_name AS customer,
    b.direction AS mode_or_direction,
    b.pol,
    b.pod,
    NULLIF(concat_ws(' '::text, b.vessel_name, b.voyage_no), ''::text) AS carrier,
    NULLIF(array_to_string(b.container_nos, ', '::text), ''::text) AS cargo_ref,
    b.etd,
    b.eta,
    booking_stage(b.id, b.direction, b.cancelled, b.voided) AS stage,
    booking_next_action(b.id, b.direction, b.cancelled, b.voided) AS next_action,
    la.changed_at AS last_update_at,
    la.actor_name AS last_update_by,
    COALESCE(b.cancelled, false) AS cancelled,
    COALESCE(b.voided, false) AS voided,
    NOT COALESCE(b.cancelled, false) AND NOT COALESCE(b.voided, false) AND (EXISTS ( SELECT 1
           FROM unnest(ARRAY[b.planned_si_cutoff, b.planned_vgm_cutoff, b.planned_cy_cutoff]) c(c)
          WHERE c.c IS NOT NULL AND c.c >= now() AND c.c <= (now() + '3 days'::interval))) AS flag_cutoff,
    b.direction = 'Import'::text AND NOT COALESCE(b.cancelled, false) AND NOT COALESCE(b.voided, false) AND b.free_days_dest IS NOT NULL AND (COALESCE(b.arrival_date, b.eta::date) + b.free_days_dest) >= CURRENT_DATE AND (COALESCE(b.arrival_date, b.eta::date) + b.free_days_dest) <= (CURRENT_DATE + 3) AS flag_free_days,
    COALESCE(b.workflow_status = 'Hold'::text, false) AS flag_credit_hold,
    lower(concat_ws(' '::text, b.booking_ref, b.booking_party_name, b.pol, b.pod, b.vessel_name, b.voyage_no, b.hbl_no, b.mbl_no, array_to_string(b.container_nos, ' '::text), ( SELECT string_agg((x.bl_number || ' '::text) || COALESCE(x.mbl_number, ''::text), ' '::text) AS string_agg
           FROM bls x
          WHERE x.booking_id = b.id))) AS search_text,
    b.created_at,
    b.is_test,
    b.sales_owner_id,
    ( SELECT p.name
           FROM profiles p
          WHERE p.id = b.sales_owner_id) AS sales_owner_name,
    false AS flag_vendor_bill
   FROM bookings b
     LEFT JOIN LATERAL last_update_of(b.id) la(changed_at, actor_name) ON true
  WHERE is_staff()
UNION ALL
 SELECT f.tenant_id,
    'ff'::text AS kind,
    f.id,
    f.ref,
    f.customer_name AS customer,
    f.mode AS mode_or_direction,
    COALESCE(f.port_of_loading, f.origin) AS pol,
    f.destination AS pod,
    NULLIF(COALESCE(f.line_name, f.carrier_name, concat_ws(' '::text, f.airline, f.flight_no)), ''::text) AS carrier,
    NULLIF(COALESCE(f.awb_no, f.lr_number, f.number_of_containers), ''::text) AS cargo_ref,
    COALESCE(f.pol_etd, f.etd) AS etd,
    COALESCE(f.pod_eta, f.eta) AS eta,
        CASE
            WHEN f.workflow_status = 'Cancelled'::text THEN 'Cancelled'::text
            WHEN f.lc_stage IS NOT NULL THEN f.lc_stage
            ELSE f.stage
        END AS stage,
        CASE
            WHEN f.workflow_status = 'Cancelled'::text OR f.stage = 'Closed'::text OR f.lc_closed THEN NULL::text
            WHEN f.lc_stage IS NOT NULL THEN f.lc_next
            ELSE ( SELECT s.name
               FROM ( VALUES (1,'Booking'::text), (2,'Carrier & Pickup'::text), (3,'Documentation'::text), (4,'Export & Transit'::text), (5,'Arrival & Delivery'::text), (6,'Financial Close'::text), (7,'Closed'::text)) s(ord, name)
              WHERE s.ord = (( SELECT s2.ord + 1
                       FROM ( VALUES (1,'Booking'::text), (2,'Carrier & Pickup'::text), (3,'Documentation'::text), (4,'Export & Transit'::text), (5,'Arrival & Delivery'::text), (6,'Financial Close'::text), (7,'Closed'::text)) s2(ord, name)
                      WHERE s2.name = f.stage)))
        END AS next_action,
    COALESCE(f.lc_last_at, la.changed_at) AS last_update_at,
    COALESCE(f.lc_last_by, la.actor_name) AS last_update_by,
    COALESCE(f.workflow_status = 'Cancelled'::text, false) AS cancelled,
    false AS voided,
    false AS flag_cutoff,
    false AS flag_free_days,
    COALESCE(f.credit_hold, false) AS flag_credit_hold,
    lower(concat_ws(' '::text, f.ref, f.customer_name, f.origin, f.port_of_loading, f.destination, f.carrier_name, f.line_name, f.mbl_no, f.hbl_no, f.agent_booking_no, f.awb_no, f.lr_number, f.vessel_name, f.voyage_no)) AS search_text,
    f.created_at,
    f.is_test,
    f.sales_owner_id,
    ( SELECT p.name
           FROM profiles p
          WHERE p.id = f.sales_owner_id) AS sales_owner_name,
    (EXISTS ( SELECT 1
           FROM vendor_bills vb
          WHERE vb.ff_shipment_id = f.id AND vb.status = 'Variance'::text)) AS flag_vendor_bill
   FROM ff_shipments f
     LEFT JOIN LATERAL last_update_of(f.id) la(changed_at, actor_name) ON true
  WHERE is_staff();
