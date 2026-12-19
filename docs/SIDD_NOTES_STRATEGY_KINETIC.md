# Strategy data, Kinetic (approved 19 Dec 2026). Shared notes for the RKS strategy build too.

Spec: main channel strategy-data/README.md + Kinetic_build_spec.md. Plan doc "RKS and Kinetic strategy data plan".

## SQL 1950 (claimed by the Kinetic build; RKS please reuse, do not add second copies)
- enquiries (shared, Admin only): `source` (mail|portal|phone|agent|referral|walk_in), `received_at` timestamptz,
  `lost_to` text (kept only on Lost), `quote_version` int default 1.
- bookings (Kinetic NVOCC): `business_type` (free_hand|nominated_agent|nominated_hq), `nominated_by_agent_id`,
  `request_sent_at`, `confirmed_at`, `booking_copy_sent_at` (timestamptz).
  RKS freight lives on ff_shipments: the same three times and business type there are for the RKS build to add (not in 1950).
- `party_lane_capacity` (shared, Admin only): party_id, direction, pol, pod, boxes_per_month, current_forwarder, line, note.
- kl_settings `strategy_idle_alert` {"boxes":20,"days":15} for Kinetic.
- No sales owner anywhere.
