# RKS change 7: roll-over at POL and transhipment (Siddharth, approved 18 Dec 11:47 PM IST, "Go with this")

Approved spec: button at transhipment AND POL loading; fields: where (POL/TS port), old vessel/voy, new vessel/voy/ETA, reason group
Customer (cargo/docs late, customs hold) or Line/Agent (space, overbooking, port omission, no equipment) + comment; booking switches to
new vessel/ETA, marker on lifecycle, multiple roll-overs kept; report by agent, line, port, reason, days added.

## Database (SQL 1570, applied on live 19 Dec, proof 11/11)
- `ff_rollovers`: one row per roll-over of a booking (ff_shipments), all kept. Where (POL / TS), port, old and new vessel and voyage,
  old and new ETA at POD, days added, reason group and reason, comment, the booking's agent and line at that moment, who and when.
  Company-scoped; read with the same rule as the transhipment vessels (plus Reports access). Nobody writes it directly. Audited.
- `ff_roll_over(...)`: the only way in. Needs booking edit (rb.shipment.use) or Admin; refused on a closed or cancelled booking.
  - POL: booking vessel and voyage become the new ones (vessel linked to the master when the name matches), POD ETA the new ETA,
    POL ETD the new ETD when typed. Refused once On board / sailed is ticked.
  - Transhipment: the chosen leg (ff_tranship_vessels) gets the new vessel, voyage, POD ETA and ETD from the port when typed; with no
    leg saved yet a new leg is added at the typed port (old vessel and voyage are typed). The booking's POD ETA follows when it is the
    last leg.
  - Days added = new ETA - old ETA (the leg's POD ETA, else the booking's).
- Tested on live inside a rolled-back block (RKSF2627000052): POL roll +7 days, transhipment roll adds a leg, wrong reason refused.
  Nothing was left behind.
- Undo: 1570_undo.sql.
- Kinetic's NVOCC bookings use their own old roll table (booking_rolls, 0260). ff_rollovers works for any freight-job company.

## Screens
- Lifecycle, step "On board / sailed" (imp_on_board / exp_sailed): "Roll over" link (booking edit right or Admin, RKS only for now).
  Form: At POL / At transhipment (POL greyed after sailing), transhipment leg picker, old vessel shown, new vessel, voyage, ETD
  (optional), ETA at POD, reason grouped Customer / Line or agent, comment. Shows the days it adds before saving.
- Marker: a "Rolled over" chip on the step (with the count from 2) and one amber line per roll-over under it.
- Reports > Roll-overs (RKS only): tiles (roll-overs, bookings rolled, due to line or agent, due to customer, days added),
  table by agent / line / port / reason, agents with roll-overs due to line or agent, reasons, and every roll-over with a link to
  the booking. Follows the page's year, months, direction, customer, agent, line, POL and POD.
