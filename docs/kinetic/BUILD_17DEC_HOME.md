# Kinetic Home build, 17 Dec (area HOME, branch claude/kb-home)

Audit rows 006 and 007 (and the H1-H6 notes they replace). Kinetic only: RKS Home (OpsHome) and Fedrex Home (KineticHome) look and behave as before.

## (a) Commits

- 8a8e27f Kinetic Home: pure counts for approvals, boxes, NVOCC bookings and needs-you rows, with offline tests
- 8b0c4e4 RKS Home: export its building blocks for the Kinetic Home (no change to RKS)
- bb4860f Kinetic Home: approvals and rate, NVOCC section, then Freight forwarding, then Admin-only money (audit 006, 007)
- (this file) docs: Kinetic Home build report

## (b) What people see (Kinetic Home only)

Order on the page now follows the menu: top strip, NVOCC, Freight forwarding, then Money (Admin only). The lone top "New booking" button is gone.

Top strip
- "Waiting for your approval" (was "Close requests"): counts pending requests of the important kinds only (list below), and leaves out requests made by test logins. The note says how many others are on the Approvals page. Shown to Admin and to anyone with the Approvals page tick. Opens /approvals.
- USD rate tile (the RKS one, with Enter rate).

NVOCC section (heading "NVOCC", button "New NVOCC booking" for people with the NVOCC new-booking tick)
- Open NVOCC bookings (and how many made this month), On the water, Arriving in 7 days, Free days ending. Counts read NVOCC bookings only; test bookings (is_test) are never counted.
- Arriving in 7 days: when bookings have no ETA, the card says "Not set" with "ETA not set on N bookings" instead of 0 (K-F59).
- Boxes available (of the fleet total), With customers or on water, In M&R (split: empty back, survey due / damaged or in repair), Detention running ("N boxes", normal font, not a typewriter font). Box counts come from each box's last move through the Fleet page's own loader (loadFleet + lastMoveGroup), not from containers.fleet_status, which is blank on all 344 live boxes. Amounts on the Detention card only for people who see amounts.
- Needs you today: NVOCC work only. Boxes out too long (past free days), Free days ending soon (3 days), M&R estimates waiting, CRO expired with no box picked up, Hazardous cargo without MSDS, port short of boxes, agency agreement ending (Admin). Approvals are no longer listed here; they stay in the bell and on Approvals. Says "Nothing in NVOCC needs you today." when empty.
- Fleet by port: from the same box states as the cards above, port names matched whatever their case, with "Need in 14 days" from kl_home_fleet.
- Bookings by step and Your list today (as before).

Freight forwarding section (heading "Freight forwarding", button "New freight booking")
- The RKS Home counts for FF bookings: Open bookings, On the water, Arriving in 7 days ("ETA not set on N" as above), Free days ending.
- Arriving in the next 7 days: when nothing arrives, the card is a single line ("Nothing arrives in the next 7 days" or "Nothing yet · ETA not set on N bookings"), not a big empty box.
- Bookings by stage, Documents pending, TEU. Staff also see My day, Recently opened and My requests.

Money (Admin only, marked Admin only)
- Overdue receivables, Unbilled shipments (freight forwarding), Containers under detention (freight forwarding), Agent SOA open.
- NVOCC this month: now says "each currency totalled on its own, not converted", which is what kl_home_money does (it sums per currency; it does not use the USD rate table). D&D and M&R money as before.

Every number shows a grey placeholder while it loads, never a "0" flash. No typewriter font on Home numbers or booking numbers.

## (c) SQL

None written. Range 1370-1379 unused. The app needs no new SQL; it uses what is live (1002, 1005, 1012 functions). Where 1012 is missing the cards say so (Not switched on, file 1012).

## (d) Not done, and why

- Page Down blank strip (007c): could not reproduce here (no browser in this session). The one Kinetic Home cause I could find is fixed: the Fleet by port table sat in an `overflow-x-auto` box, which makes the box scroll up and down too, so it could catch Page Down; it is now `overflow-x-auto overflow-y-hidden`. If the strip still shows, it is in the shared layout, for the shell engineer: `html, body, #root { height: 100% }` (src/index.css) with the page scrolling on the document while the sidebar is `sticky top-0 h-screen` and the top bar is sticky. Check in the browser which element has scrollTop > 0 after Page Down (document.scrollingElement vs body vs #root vs main). If it is body or #root, change `html, body, #root { height: 100% }` to `min-height: 100%` on body and #root, so only the document scrolls. I did not edit src/components/layout or index.css.
- Fleet page itself still counts boxes from fleet_status (all "Unknown" today). For both pages to agree, FleetPage.tsx should count and chip by `lastMoveGroup(b)` / `lastMoveState(b)` (added to src/pages/kinetic/klFleet.ts in this branch) instead of `b.group` / `b.fleetStatus`. Fleet is another engineer's area, so I did not change FleetPage. The move form and box allocation must keep using fleetStatus (what the database checks), so `toBox` is unchanged.
- Server approval rules and Permissions ticks unchanged, as asked. The KEEP/OFF list only changes what Home counts.
- The FF "Needs your attention" list (same POL/POD, ETA moved, no SI before cut-off) was never on the Kinetic Home (Kinetic used the RKS admin layout, which does not have it), so it is not added.

## Approval kinds (006b), for Ameya to read

KEEP on Home (src/pages/kinetic/klHome.ts HOME_APPROVAL_KEEP): invoice_note, credit_note, discount, mark_as_paid, invoice_identity, identity_change, do_release, invoice_release, dnd_waiver, detention_waiver_early, booking_reopen, soa_reopen, statement_reopen, soa_no_carry, agent_charges, hazardous_cargo, sanctions_check, portal_waiver, portal_soa_dispute.

OFF (HOME_APPROVAL_OFF): booking_field_edit, ff_field_edit, booking_change, booking_hold, booking_resume, booking_reuse, booking_delete, master_addition, master_change, bl_edit, amendment_request, document_request, booking_request, booking_close, booking_costing, credit_hold, repair_estimate, leave_request, invoice, party_document, portal_account, quotation_margin, vendor_bill_variance, oog_cargo, blacklist, agent_gate, portal_si, portal_vgm, portal_bl_approve, portal_bl_change, portal_do_request, portal_payment_proof, portal_gate_event, portal_survey, portal_soa_confirm, portal_hbl_change.

Per-person ticks (appr.type.<kind>.use, live access_catalogue): they exist for Kinetic for every KEEP kind except booking_reopen (its tick is RKS-only), soa_reopen and statement_reopen (no tick at all). OFF kinds with no Kinetic tick: booking_close, booking_hold, master_addition (RKS-only), booking_delete, booking_costing, leave_request, quotation_margin (none).

Live today: 8 pending Kinetic requests (3 master_change from TEST logins, 4 party_document, 1 hazardous_cargo); the new card shows 1.

## (e) Assumptions

- Test logins: profiles has no is_test column. A login is a test login when its name starts with "TEST" / "Test1" / "Test2" (test, then a digit, space, _ . - or nothing) or its email ends in -test.example (kinetic-test.example, fedrex-test.example). Approvals store the requester's name, so the name rule is what Home uses.
- Box state: a box with no fleet status is counted from the last move written on it (the fleet sheet status: Gate In Empty, Pickup by Shipper ...), with the Fleet page's own mapping. "Gate In Empty" is counted under M&R as "empty back, survey due" (the Fleet group rule).
- Need in 14 days is joined to the box table by port name, case and spaces ignored.
- Boxes out too long: a running D&D clock past free days, or a box out with the customer longer than its free days since its last move.
- Expired CRO: status Issued, not voided, valid-till date before today, no box picked up on it, booking still open.

## (f) Routes or menu entries needed from the shell engineer

None. Links used already exist: /approvals, /nvocc, /nvocc/:id, /nvocc?new=1, /freight, /freight?new=1, /fleet, /fleet/balance, /dnd, /mnr, /agreements, /detention, /accounts, /soa, /my-requests.

## (g) Verification

- `npx tsc -b`: exit 0, no errors.
- `npx oxlint src/`: exit 0, 0 errors. New warnings: 4 react(only-export-components) in src/components/ops/OpsHome.tsx from the new exports.
- `node tests/kinetic/run.mjs`: 45 checks passed.
- `node tests/home/run.mjs`: "home kpi: ok" and "Kinetic Home: 15 checks passed" (new file tests/home/klHome.test.mjs; run.mjs now runs both, and bundles the Kinetic one with a dummy database address so klFleet.ts loads; nothing is fetched).
- `npx vite build`: built (only the usual large-chunk warning).
- Live database: read-only SELECTs only.
