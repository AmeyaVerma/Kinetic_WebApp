# Change 7 (19 Dec 2026): roll-over on Kinetic NVOCC bookings

His decision ("Go with this"): Roll over button at transhipment AND POL loading; fields: where (POL/TS port), old vessel/voy,
new vessel/voy/ETA, reason group Customer (cargo/docs late, customs hold) or Line/Agent (space, overbooking, port omission,
no equipment) + comment; booking switches to new vessel/ETA, marker on lifecycle, multiple roll-overs kept; report by agent,
line, port, reason, days added.

This file covers the NVOCC side (public.bookings). The freight side (ff_shipments, RKS and Kinetic freight) is built by the RKS team.

## Built
- SQL 1710 (`supabase/migrations/1710_kl_rollovers.sql`, undo, proof). NOT applied. Proved on live inside a transaction that
  was rolled back (19 Dec 02:07Z): roll-over saved as a Kinetic Admin, booking moved to the new vessel, voyage, ETD and ETA,
  vessel legs built for an older booking with none, empty vessel refused, nothing left behind.
  - `kl_rollovers`: one row per roll-over with old and new vessel, voyage, ETD, ETA, reason, comment, days added and a copy of
    direction, line and overseas agent at that time. Read: NVOCC readers of the company. Add: NVOCC writers. Fix or delete: Admin.
  - `kl_roll_over(...)` (runs as the caller): saves the row and moves the booking in one step.
- Lifecycle: under "Loaded on vessel" (POL) and "Transhipment discharge and load" each roll-over shows as an amber line,
  with the Roll over button until the next leg is under way (Sailed for POL, Discharged at POD for transhipment).
- Shipment tab: "Roll-overs" card with every roll-over and the Roll over button.
- Reports > NVOCC > Roll-overs: by agent, line, port or reason; Customer and Line/Agent counts, days added, average; CSV.
- Files: `src/pages/kinetic/klRolloverRules.ts` (pure), `klRollover.ts` (database), `src/components/kinetic/KlRollover.tsx`,
  `KlLifecycle.tsx`, `BookingDetailPage.tsx`, `reports/NvoccReports.tsx`, test `tests/kinetic/rollover.test.mjs`.

## Readings where the decision is silent
- Days added = new ETA at POD less the old ETA at POD (blank when either is missing).
- Agent on the report = the overseas agent: origin agent for an import, destination (POD) agent for an export.
- A transhipment roll-over needs the onward vessel as vessel 2 under Shipment details; on 19 Dec no Kinetic booking had
  more than one vessel leg, so the transhipment button shows only once a second vessel is added.
- Anyone who edits NVOCC bookings can roll over; only an Admin can change or delete a saved roll-over (in the database).
