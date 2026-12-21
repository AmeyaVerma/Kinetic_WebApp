# Kinetic: slot cost per NVOCC booking (21 Dec 2026)

Siddharth's approved NVOCC idea 2: each booking shows its slot cost so the margin is the real one.
Branch claude/kinetic-slot-cost-21dec, on top of claude/kinetic-rks-parity-21dec. Goes live in the combined Kinetic merge (his word, 21 Dec 8:52 PM).

## Database: 2510_kl_slot_costs.sql (NOT RUN; undo 2510_undo.sql; proof 2510_proof.sql)
- kl_slot_rates: slot partner, POL, POD, box type, rate per box, USD or INR, valid from/to, in use. Blank POL/POD/type = any.
- kl_booking_slot_costs: per booking and box type: boxes, rate, currency, partner, sheet rate used, the buy line written.
- kl_slot_rate_match(booking, box type): best rate (exact lane > partial > any; type match > blank; newest), valid on ETD else booking date.
- kl_set_booking_slot_costs(booking, rows): Admin only, Kinetic only. Replaces the booking's slot rows and writes one buy line
  per box type ("Slot cost 20GP - partner") into booking_charges. Other lines untouched. So every sell - buy margin
  (Rates tab, NVOCC list, reports) already counts the slot. NVOCC stays buy and sell only.
- Tested on a local Postgres 16 with stubs: matching, replace not stack, clear, refuses RKS bookings and non-Admins, undo + re-run.

## Screens
- Booking > Rates (Admin): cards Sell / Slot cost / Other buy / Real margin (a box, % of sell); warning when no slot cost yet.
  Slot cost card: one row per box type from the container rows (else type x qty), rate filled from the sheet, editable, Save.
  Slot buy lines can't be deleted from the costing table (change them on the Slot cost card).
- Settings > NVOCC rules: Slot rates card (add, edit, delete).
- NVOCC list Profit column: "no slot cost" mark under the figure; CSV gets a Slot cost column. Admin only.
- Before 2510 runs, the cards say it is not switched on; nothing breaks.

## Tests
tests/kinetic/slot.test.mjs (in tests/kinetic/run.mjs). tsc, oxlint (0 errors), vite build pass.
