# Kinetic portals: RPC outline

Portal users (role customer or agent) never read tables directly. They call these functions (`sql/007`), each `security definer`, each checking `portal_kind()` and the party or agent id first. Typed signatures are in `code/kinetic-domain.ts` → `interface Rpc`.

## Rule for every portal action
A portal action never changes a record. It creates an `approvals` row with `entity_type = 'portal_<type>'`. Staff accept or reject it on K21 with `kl_decide_portal_request`. Gate moves apply on accept; money requests (waiver, SOA dispute) are Admin only.

## Customer (P01, P02)

| Function | Returns | Notes |
|---|---|---|
| `kl_customer_my_bookings()` | booking id, number, direction, POL, POD, ETD, ETA, status, box count, open requests | Only bookings where `booking_party_id` is their party |
| `kl_customer_box_clock(p_booking)` | per box: clock start, days used, free days, free left, first charge date, first rate, currency | No tariff table, no amounts so far |
| `kl_portal_request('si' \| 'vgm' \| 'bl_approve' \| 'bl_change' \| 'waiver' \| 'do_request' \| 'payment_proof', p_booking, p_payload)` | approval id | Payload is free JSON; attach file paths from storage |
| `kl_portal_request_booking(p_payload)` | booking_requests id | New booking request; staff turn it into a KLNVO booking |

## Agent (P03, P04)

| Function | Returns | Notes |
|---|---|---|
| `kl_agent_boxes_at_my_port()` | boxes whose current port is theirs or whose booking names them as POD agent | No customer names or money |
| `kl_agent_report_gate_move(container_no, event, event_at, depot_name?, eir_path?, note?)` | approval id | Box moves only after staff accept |
| `kl_portal_request('survey' \| 'hbl_change' \| 'do_request' \| 'soa_confirm', ...)` | approval id | |
| `kl_agent_my_statement(p_month)` | SOA lines of a month Admin has published (`soa_months.published_to_agent_at`) | Nothing before publish |
| `kl_agent_dispute_soa_line(p_line, p_note)` | approval id | Marks the line disputed; Admin decides |

## Staff side

| Function | Who | Notes |
|---|---|---|
| `kl_decide_portal_request(p_approval, p_accept, p_reason?)` | Staff with `kl.portal_requests.use`; money types Admin only | Accept applies a gate move through `container_events`, so every fleet rule still runs |

## Not built yet (spec only)
- Payment proof upload to storage and the Accounts matching step.
- Notifications (email or WhatsApp) when a request is accepted or rejected.
- Agent HBL change request turning into a new BL version.
