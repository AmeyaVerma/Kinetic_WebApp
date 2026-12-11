# T3 Booking pages: notes (Duet C)

Branch: `redesign/booking` (from `rks-redesign-base`), pushed after every commit. T1-CP1 merged (adfe46e); T3 uses `src/components/ui/` (Card, Chip, Tabs, AdminOnlyTag, LockPage, DateInput, format) through `rks-booking/ui.tsx`. Migrations 0620–0629 are files only, not applied.

## Done
- 08 Overview shell, header, stage strip, tabs (Invoicing and Rates render their slot only). Money card Admin only; staff never query ff_agent_rates. No Sales owner.
- 12 Lifecycle (`LifecycleView.tsx`): import 27 / export 25 in three groups, role tags, Done / Pick date / Untick, Mark next step done, Close shipment = Admin approves, one help line. Ship animation unchanged.
- 07 New booking (`NewBooking.tsx`): Basics, Route and vessel, Containers, Rates (Admin only), Review. POD = POL blocked inline. Draft saves itself every 4 s. Side panel: Admin lane memory + customer check (no credit limit); staff last booking with Use these details. `RksBookingWizard` opens it for New booking; Reuse booking keeps the old form, so FreightPage (T2) needs no change.
- 09 Shipment (`ShipmentView.tsx`): Parties, Routing, Cargo cards plus numbers, arrival/export, handling. Same Edit / Save; key fields from non-Admins go to Approvals; Save refuses POD = POL.
- 10 Container info (`ContainerInfoView.tsx`): containers table, then dates per container with Mark for all on the first row.
- 11 Documents (`DocumentsView.tsx`): arrival notice locked until MBL, HBL, invoice, packing list are in (lists what is missing); SI vs HBL draft table with mismatches, Ask agent to correct (a prepared message, nothing sent from the app), Send to customer portal; checklist with upload below.
- 15 Comments (`CommentsView.tsx`): name, role, time, @mention notifies; People on this booking: owner and Accounts.
- 16 History (`HistoryView.tsx`): search, filter by person and change type; when, who, what, before, after; staff see "Changed rates · Admin only".

## DB requests (files only)
- 0620: switch off imp_stuffing, imp_si_draft, imp_si_confirmed on RKS import lists (T4 owns lists; T4's file wins if it rewrites them).
- 0621: database refuses Close shipment ticks from non-Admins.
- 0622: `rks_lane_memory_new(party, pol, pod)` last 3 with sell/buy/rebate, and `rks_customer_check(party)` outstanding + KYC. Admin only. Page says "needs 0622" until applied.
- 0623: `ff_shipments.customer_reference`. Until applied, the reference goes into the first comment.
- 0624: `rks_booking_comments(ff)` (comments with author role) and `rks_booking_people(ff)` (owner = who created it, Accounts = Finance members). Falls back without roles.
- 0625: `rks_booking_history_detail(ff)`: field, lifecycle, document and rate changes with before/after; rates read "Changed rates · Admin only" for non-Admins. Falls back to `rks_booking_history`.
- Note: `has_sensitive` was dropped in 0317, so the T3 files use `auth_role() = 'admin'` for money.

## Questions
- Import step 7 in section 7 is "SI checked against HBL draft", but screen 12 says imports never show SI steps. I kept step 7 and hid only stuffing, SI draft and SI confirmed. Which is right?
- Overview "Next step" asks for a due date, but steps have no planned date in the database. The card shows POL ETD or POD ETA for vessel-bound steps. Add a planned date per step?
- Spec says a non-Admin changing "party" goes to Approvals. Today only the booking party is a key field (shipper, consignee, notify save directly). Should those three need approval too?
- Customer KYC has no table for customers; 0622 reads it as IEC and GSTIN on file (or a waiver). Is that the KYC meant?
