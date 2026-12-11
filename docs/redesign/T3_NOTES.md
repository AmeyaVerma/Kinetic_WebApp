PUSH FAILED: the first session had no push access to AmeyaVerma/Kinetic_WebApp (git proxy 403, repo not in the session's sources). Commits are kept locally and as a git bundle plus patches in the project folder (rks-redesign-t3/). The repo has since been added to the channel; a fresh session continues from the bundle.

# T3 Booking pages: notes (Duet C)

Branch: `redesign/booking` (from `rks-redesign-base`). Migrations 0620–0629, files only. T1-CP1 not merged yet (no redesign/shell branch on origin when checked).

## Done
- Lifecycle spec lists (import 27, export 25) with role tags and groups: `src/components/rks-booking/lifecycleSpec.ts`.
- 08 Overview shell: `src/components/rks-booking/` (RksBookingPage, BookingHeader with stage strip Booked to Delivered and next action, OverviewCards, slots, bk.css, ui.tsx, useBookingSteps). FfDetailPage routes RKS to it; the Kinetic page is unchanged.
- Tabs: Overview, Shipment, Container info, Documents, Lifecycle, Invoicing (slot), Rates (slot, Admin only), Comments, History. Old ?tab=product/activities links map to Shipment/Container info.
- Money card (sell, buy, rebate, profit, margin in INR at the latest USD rate) is mounted for Admin only, so staff never query ff_agent_rates.
- Sales owner removed from the RKS booking page. Ship line animation untouched.
- `lifecycleProgress.ts` now uses the same per-direction step list (`ownSteps`) as the lifecycle spec.

## Next (in T3_BOOKING.md order)
1. 12 Lifecycle: rebuild the Lifecycle tab content (groups, role tags, Done / Pick date, Mark next step done, Close = Admin approves, help line). Today it mounts the existing LifecycleTab.
2. 07 New booking wizard, 09 Shipment, 10 Container info, 11 Documents, 15 Comments, 16 History.
3. SQL 0620: switch off imp_stuffing, imp_si_draft, imp_si_confirmed on RKS import lists and recompute import bookings.
4. Merge T1-CP1 when Ameya names Duet A's branch; swap bk.css fallbacks for T1 components.

## DB requests
- (planned) 0620 as above, not written yet.

## Questions
- Import step 7 in section 7 is "SI checked against HBL draft", but screen 12 says imports never show SI steps. I kept it in the 27-step list and hid only stuffing, SI draft and SI confirmed. Which is right?
- Overview "Next step" asks for a due date, but steps have no planned date in the database. For now the card shows POL ETD or POD ETA as the due date for vessel-bound steps. Should a planned date per step be added (a SQL file)?
