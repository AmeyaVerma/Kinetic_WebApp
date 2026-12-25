# Change 9 (19 Dec 2026): "On water" reads "On board"

Siddharth's words: "change the on water tab to on board". Approved as label only, both companies.

Database untouched. The 0800 stage engine still returns "On the water" in `status` and `chip_label`, and Kinetic's
fleet group value is still `'On water'` (matches SQL `kl_fleet_group`). The screens change the words when they read them:

- `src/lib/onBoard.ts`: `onBoard()` turns "On the water" into "On board". Used where the stage is read
  (`ops/data.ts` loadStages, `rks-booking/useBookingSteps.ts` readBookingEngine), so the list chip, DSR status
  (screen, Excel, PDF), booking header and Tracker all show "On board".
- RKS: Bookings tab, Home stage chips and the "On board" stat cards (note now "Sailed, not yet discharged"),
  booking stage strip (Booked · Sailed · On board · Arrived · Delivered), old-rule chip label.
- Kinetic: Fleet tab and legend (`fleetGroupLabel()` in `klDomain.ts`), fleet map legend, list and vessel heading,
  Home notes, NVOCC Home filter note, containers CRO chip and hint, agent portal status, Fleet help text.
- Chip colour rule also knows "on board".

Tests: home, kinetic, portal pass; build passes. Smoke and readback need live test logins (not run here).
