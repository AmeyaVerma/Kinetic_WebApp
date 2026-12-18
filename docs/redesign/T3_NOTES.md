# T3 Booking pages: notes (Duet C)

Branch: `redesign/booking` (from `rks-redesign-base`), pushed after every commit. T1-CP1 merged (adfe46e); T3 uses `src/components/ui/` (Card, Chip, Tabs, AdminOnlyTag, LockPage, DateInput, format) through `rks-booking/ui.tsx`. Migrations 0620–0629 are files only, not applied.

## Done
- 08 Overview shell, header, stage strip, tabs (Invoicing and Rates render their slot only). Money card Admin only; staff never query ff_agent_rates. No Sales owner.
- 12 Lifecycle (`LifecycleView.tsx`): import 27 / export 25 in three groups, role tags, Date / Done / Untick (date and tick are separate), Mark next step done, Close shipment = Admin approves, one help line. Ship animation unchanged.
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
- 0626: bell reminds every day before a step's future planned date ("Coming up: <step> on <date>", same step_confirm setting); 0522's "Did the <step> get completed?" carries on from the date until Done. No upper limit on how far ahead.
- Note: `has_sensitive` was dropped in 0317, so the T3 files use `auth_role() = 'admin'` for money.

## W3 (wave 2): HBL draft approval in the customer portal
- Documents, SI against HBL draft card: Send to customer portal opens a review (Waiting); Take back from portal withdraws it. Below the table, Customer approval: status, who sent it, who approved or asked for a correction (name, company) and when, the correction text, earlier rounds. The checklist's Show on portal for an HBL draft uses the same send.
- Portal (`ExternalPortal`, customer logins): HBL drafts tab (shows once a draft exists; badge = waiting). View draft, Approve (with a confirm), or Ask for a correction (text). Viewer logins see it read-only.
- Customer approval is a record only; staff Compare and approve on the HBL draft row is unchanged.
- 0650: table `ff_hbl_draft_reviews` + `rks_send_hbl_draft_to_portal`, `rks_hide_hbl_draft_from_portal`, `rks_hbl_draft_reviews(ff)` (staff), `rks_portal_hbl_drafts()`, `rks_portal_hbl_draft_file(review)`, `rks_portal_decide_hbl_draft(review, approve, correction)`. Portal is scoped to the booking party by `portal_party_id()`. Answer notifies Admin, Documentation and the sender on the bell (type `hbl_draft_review`). Until applied the page sends the draft the old way and says "needs 0650".
- 0651: `rks_booking_history_detail` again (0625 + three Documents rows: sent, customer's answer, taken back). Apply after 0625 and 0650.
- Edge function `portal-download`: new `hbl_draft_review_id` branch signs the draft from `ff-doc-files` (view only). Needs a redeploy.
- Checked: 0650 and 0651 run on a local Postgres with stub tables (send, older round withdrawn, SI refused, Viewer refused, empty correction refused, second answer refused, staff bell row, History rows). Not tested live: no DB access, edge function not deployed, not clicked through with a real portal login.
- 0652: sending a draft also queues an email to the booking party's portal logins (notification_outbox, provider `off:system@rks-global.com`, like 0504), one per new review; no login with an email = one Skipped row. Nothing sends until a sender is on. Apply after 0650.
- Answers (Siddharth, 11 Dec): (1) only the booking party's portal login sees it (as built); (2) yes, email the customer from system@rks-global.com (0652); (3) staff approve separately (as built).
- Still open: (4) bell label and icon for `hbl_draft_review` belong in T1's RksNotifications.tsx (not edited); it shows under All meanwhile.

## Decisions (Siddharth, 11 Dec)
- Import step 7 (SI checked against HBL draft) stays. 0620 already keeps it.
- Each step has a date and a tick. Date can be any day, future included (save_ff_step, marked Planned by 0522; container dates by set_ff_container_dates, future allowed since 0521). The bell reminds daily before the planned date (0626, "Coming up") and from it until Done asks "Did the <step> get completed?" (0522 step_confirm), and the step row shows the same question with Done / Change date. Done ticks with the planned date once that day has come, otherwise today. Overview "Next step" Due shows the next step's own date; the vessel date only when none is set.
- Shipper, consignee and notify save without Admin approval (already so: not key fields).
- KYC = IEC and GSTIN on file (0622 as written; a waiver shows "Waived").
