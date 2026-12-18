# Kinetic NVOCC build notes

Branch `claude/kinetic-nvocc-uw2cgl`, started from `origin/main` at 87fd27e on 12 Dec 2026.
Source: Siddharth's pack on branch `kinetic-handoff` (folder `kinetic-handoff/`, used as reference only, not merged).
SQL range 1000–1049, files only. Nothing here has been run on Supabase.

## How Kinetic shares the RKS screens (P0)

One switch does it: `rksLook(kind)` / `useRksLook()` in `src/lib/company.ts` is true for RKS **and** Kinetic.
Every gate that used to say "RKS only" for a *look or behaviour* now reads `rksLook`. Gates that are about
**brand or company data** (name, logo, colours, code KL, bank label, MFA setting, ICD list for FPOD) still
read the company kind. Booking rules already came from `useFfKind()`, which is `rks` for Kinetic because
`company_settings.ff_rks_rules` is on.

### P0 gate list (feature | was | now)

| Feature | Was | Now |
|---|---|---|
| Side menu (RksSidebar groups, order, My requests button, control group Admin-only) | RKS only, Kinetic had its own flat menu | Shared. Kinetic uses the K01 rail: Main, Equipment, Documents, Finance, Network, Control |
| Home | RKS: Ops home; Kinetic: old NVOCC home | Shared Ops home; Kinetic adds the NVOCC section until K01 (P11) |
| Warning icon, notifications, version watch | RKS look | Shared (layout already common) |
| Freight bookings list `/freight` (KLF) | RKS: OpsBookings; Kinetic: legacy list | Shared OpsBookings. KLF numbers come from the server trigger `assign_ff_ref()` (0251) using `ff_booking_series = KLF` |
| Booking page `/freight/:id` | `useFfKind` already rks for Kinetic | Unchanged (already shared) |
| Tracker | RKS: OpsTracker | Shared |
| Reports | RKS: OpsReports | Shared (staff get ops reports only, money reports stay Admin) |
| Approvals (tabs, default tab, RKS list) | RKS only | Shared. Kinetic's "record only" types stay Kinetic-specific |
| My requests, KYC banner, My KYC | RKS only | Shared |
| SOA `/soa` | RKS: SoaHub; Kinetic: old SoaPage | Shared SoaHub. Kinetic keeps "no give-backs" (WA C9) |
| Finance section, Finance guard | RKS only | Shared (Admin only) |
| Invoicing panel strip, PDF button, Zoho bill link, CSV export rule | RKS only | Shared. Zoho for Kinetic shows "not connected" until set up (P6) |
| Payables / Ageing redirects | RKS only | Shared |
| Customers (no sales owner column), Party add rule | RKS only | Shared |
| Master data grouped layout, read-only for staff without Use tick, Import never for staff | RKS only | Shared. Containers tile stays Kinetic (Carriers and places group) |
| Simple masters write rule | RKS only | Shared |
| Settings (workspace, 2-step, security policy, outbox, company settings, database page) | RKS only | Shared |
| Users and Roles (person ticks screen) | RKS only | Shared. Label "Users & Roles" on Kinetic |
| Bin and year close | RKS only | Shared |
| Page you can't open: short note in place | RKS only | Shared |
| Rate cards Admin-only, no Quotations link | RKS only | Shared (Decision 6: quotes stay outside the ERP) |
| Free days `/detention` | RKS: OpsFreeDays | Shared for KLF. NVOCC free days and D&D move to `/dnd` (K13, P4) |
| Old Kinetic combined Bookings page `/bookings` | Kinetic page | Retired, redirects to `/nvocc` |

### Kept company-specific on purpose

| Place | Why |
|---|---|
| Company intro, company chooser, logo, colours, code KL | Brand (spec: only these differ) |
| MFA gate `kineticAdmin` | Kinetic's own 2-step setting |
| RKS booking wizard FPOD from ICD list (Kinetic) | KP0 answer 4 |
| SOA give-backs off on Kinetic | WA C9 |
| Party detail "self" label, invoice bank label | Company data |
| RKS route block of Kinetic-only paths (`KINETIC_ONLY_PATHS`) | RKS has no fleet, NVOCC, D&D, BL desk, DO desk, agreements; new paths added there |
| Approvals digest notification (waited > 3 days) | Kinetic feature, harmless; kept |

### Manual testing PDF (P0c)

All 38 items in `RKS_manual_testing_changes.pdf` were built on RKS screens that Kinetic now shares
(route codes, warning icon, DSR their ref, no Mine tab, History, HS codes, mandatory-only Missing, tabs All only,
arrival sheet, lifecycle tags, invoice PDF, search by refs, agent SOA, approvals chip label, reports, two roles,
KYC, workbook library, warnings and notifications panels). Item 6 (Nhava Sheva terminals) is RKS master data and
does not apply to Kinetic's port copy, which has terminals.

## Questions for Siddharth (and the choice made)

1. Staff and customer invoice totals: Ameya's rule is "staff must not see sell rates". Whether staff may see a
   customer invoice *total* is open. **Choice for Kinetic:** hidden unless the person has `kl.amounts.view`.
2. `/bookings` (old Kinetic combined list) is retired. **Choice:** redirect to NVOCC bookings.

## P1 Settings, numbering, money lockdown

- `1000_kl_settings_gates_numbering.sql`: `kl_settings` (decisions as data), `kl_tenant()`, `kl_on()`, `kl_setting()`,
  `kl_sees_profit()` (Admin only), `kl_sees_amounts()` (Admin or `kl.amounts.view`), `kl_next_no('KLNVO'|'KLMTD')`,
  safety-net triggers that fill a blank NVOCC booking number and a blank House BL number. Go-live counter reset left commented.
  Pack seeds for KLF / KLPF / KLCN / KLDN dropped: main already numbers them (0251 `assign_ff_ref`, 0309 `allocate_invoice_number`).
- `1001_kl_access_keys_money_lockdown.sql`: the 7 Kinetic ticks (sort 4001–4007), `kl_money_key()`, `access_new()` and
  `my_access()` refuse money keys to Kinetic staff even when ticked, restrictive Admin-only policies on the SOA tables,
  the 0836 credit-days guard now also covers Kinetic, `container_hire_costs` (Admin-only per diem). The copy of per diem
  out of `containers` is a commented preview for Siddharth.
- App: `src/lib/klDomain.ts` (pack helpers; roles turned into tick presets `KL_PRESETS`), `src/lib/klMoney.ts`
  (`useKlMoney()`), Settings > NVOCC rules tab (Kinetic Admin), per diem dropped from the staff store and the box page.
  Test: `tests/kinetic/run.mjs` (34 checks), added to `npm run check`.

Questions:
3. `fx_mode` (decision 8) was never answered. **Choice:** typed on each invoice, marked "waiting for a decision".
4. Containers type `HD` is mapped to 20GP (decision 10). Confirm.
5. Leak shared with RKS: `ff_shipments.sell_amount` / `quoted_sell` are on the row; screens use the masked
   `ff_shipments_read()`, but a direct API select still returns them. **Choice:** left alone (it would change RKS); fix once for both.

## P2 Fleet (K08, K09, K10)

- SQL 1002_kl_fleet_status_events.sql (pack 002, checked against main): `container_events`, new columns on `containers`
  (fleet_status, current_booking_id, current_port, current_depot_id, last_event_at), the transition trigger, ISO 6346 check
  for Kinetic boxes only, `kl_cancel_last_event`, `kl_fleet_summary()`. Kinetic-only: an event on a box of another company is
  refused. The cancel step touches `booking_containers` only if 1004 has made it (to_regclass).
- SQL 1003_kl_fleet_backfill_preview.sql (pack 009): PREVIEW only. Shows the fleet state each of the 344 boxes would get from
  its old status text; the update is commented out for Siddharth to decide.
- Screens: /fleet (K08), /fleet/:containerNo (K09), /fleet/moves (K10). Before 1002 is applied the Fleet list works out each
  box's group from the old status (same mapping as 1003) and shows a "not switched on yet" banner; moves cannot be recorded.
- Who records moves: Admin, or staff with `kl.equipment.use`. Admin-only moves (on-hire, hold, lease, off-hire, total loss)
  are refused by the trigger as well as hidden in the form.
- Damaged at gate-in records a second event, `survey_damaged`, one minute later, so the box goes to M&R (P7).
- Detention on the box page is a preview from the default tariff; the amount shows only to Admin or `kl.amounts.view`.
  The "This box this year" money card is Admin only and a placeholder until P6/P7/P10.
- No two versions: the old Container master (/master/containers/fleet) stays as the place to add boxes and edit specs
  (Admin). Its typed Status field is now read-only ("Old status") and it links to the box on Fleet, where state and moves live.
- Question 6 for Siddharth: should 1003's backfill run before go-live, and should "Gate In Empty" boxes start as
  `empty_returned` (survey due) or `available`? Choice: `empty_returned`, as in the pack.

## Local dry-run of the SQL

Each 10xx file and its proof was run on a scratch local Postgres (not Supabase) with main's migrations replayed on Supabase
stubs. Many old migrations do not replay cleanly from scratch (objects made by hand on live), so a few live columns were
added to the scratch copy by hand. This found and fixed: 1002_proof's ambiguous id, and the CRO depot rule below.

## P3 NVOCC bookings (K02, K03, K04, K05)

- SQL 1004_kl_booking_boxes_cro_status.sql (pack 003, checked against main): `booking_containers`, new CRO columns
  (cro_no, size_group, qty, depot, released_to, free_days, version, void), `kl_issue_cro` (a change voids the old CRO and
  issues the next version, `…_CRO_4X20_V2`), `kl_void_cro`, `kl_allocate_box`, `kl_unallocate_box`, `kl_pickup_box`,
  `kl_attach_import_box`, `kl_booking_status`, `kl_booking_statuses` (for the list). All Kinetic NVOCC only.
- Changed from the pack: a box can be allocated before the depot hands it out (K05 shows "Allocated"), so `picked_at`
  is set by the gate-out. A gate-out typed in Depot moves takes the booking from the box's allocation.
- Main's CRO gate (0262 `booking_issue_problem`) needs the booking's Empty Pickup Depot, so `kl_issue_cro` uses that
  depot when none is picked. The hazardous / reefer / out-of-gauge document gates of main still apply to the CRO.
- BL steps in the status read `bls.lifecycle` ('Approved', 'Released') and ignore `status = 'Cancelled'`, which is how
  main stores them (the pack used column names that do not exist).
- Not taken: `bookings.booking_type` (decision 4 leaves one value, so the column adds nothing).
- K02 list: tabs All / Export / Import / Cut-off this week / On hold / Closed; status from the boxes, falling back to
  the old milestone status with a note before 1004; Profit (sell minus buy from booking charges, per currency) Admin only.
- K04: for Kinetic NVOCC with 1004 on, the typed "Booking status" picker is replaced by the worked-out status and a
  progress strip with the next step. Before 1004 the old header stays.
- K05: new "Containers & CRO" tab (Allocate boxes, Issue / Re-issue CRO, VGM and seal per box, Take off). Imports
  attach boxes from the manifest instead. Sending the CRO by email waits for the mail sender (placeholder).
- K03: the existing NVOCC booking form is kept (one version). For Kinetic staff it no longer shows the rates step; the
  booking is created "Costing later" and an Admin enters the charges. Question 7 for Siddharth: should K03 move to the
  RKS booking form layout fully? Choice for now: keep the Kinetic form, which already has every NVOCC field.

## P4 Free days and D&D (K13)

- SQL 1005_kl_dnd.sql (pack 004, checked against main): tariffs and slabs (CRO default seeded for Kinetic: 7 / 5 free
  days, five weekly slabs), customer overrides (filled by P8 agreements), `dnd_waivers`, `kl_box_clock` (days only),
  `kl_dnd_amount` and `dnd_billing` (amount readers only), `kl_raise_detention`, `kl_cancel_detention`, `kl_dnd_board`
  (the K13 list), `kl_dnd_free_days` (staff tariff card without rates), `kl_request_dnd_waiver`, approval type
  `dnd_waiver` (Kinetic rows only in `approval_matrix`). Proof 1005_proof.sql passes on the scratch copy: export
  6 days over = 180, interim bills 4 + 2 days, no day billed twice, waiver adds days, import with 14 free days bills
  from the 2nd week rate, a stranger gets no amounts.
- Free days, first match wins: approved customer override, the live CRO's free days, the booking's own free days
  (origin for export, destination for import), the tariff. Approved waivers add days and never restart the slabs.
- Days are counted in India time (Asia/Kolkata), start day counted. bookings has no arrival_date, so the import
  "vessel arrival" option uses the ETA.
- Raise detention: Admin or kl.amounts.view tick boxes on K13 and press Raise selected. That makes draft bills; the
  booking's Invoicing tab then shows "Detention waiting for an invoice" with Put on a KLINV, which opens the RKS
  invoice editor with one line per bill ("Detention <box>, <from> to <to>, <n> days"). Saving the invoice links the
  bills to it (trigger on invoice lines); cancelling the invoice frees them again. Question 8 for Siddharth: the
  mockup says "Billed KLDN" (debit note) while the prompt says KLINV. **Choice:** KLINV, as the prompt says; the
  line's GST rate defaults to 18% in the editor (no "Detention" invoice item exists yet), Accounts can change it.
- Waivers: staff ask with days and a reason (no amount in the request); an Admin decides in Approvals (Money). An
  Admin cannot decide their own request (main's rule). If the waived days were already invoiced, Accounts raises a
  KLCN; this is said on screen, not automatic. Question 9: should an approved waiver on billed days draft the KLCN?
  **Choice:** no, Accounts raises it.
- Admin can edit the tariff's free days and slab rates on the Tariffs tab; bills already raised keep their amounts.
- K09 box page now shows the real clock from 1005 for the box's current booking; the old default-tariff preview
  stays only as the fallback before 1005.

## P5 BL, manifest and DO (K06, K14, K15)

SQL 1006_kl_bl_do_release.sql (+ 1006_proof.sql). It reuses main's release rule (0147): the Original BL and the DO
go out once every ERP Tax Invoice of the booking is paid, or an Admin overrides with a reason (release_overrides).
Main already refuses to *issue* a BL while unpaid; 1006 adds the rest, Kinetic only:
- Staff ask an Admin to release before payment (kl_request_release): a 'do_release' approval on the booking with
  the reason and no amount. When an Admin approves it (on the booking or in Approvals), a trigger writes the override
  with the Admin's name. One pending request per booking.
- A Kinetic House BL can move from Issued to Released only while the gate is open (kl_release_bl, and a guard
  trigger on bls for the same rule if anything else writes it).
- DO desk: kl_delivery_orders (one live DO per booking, numbered <booking>-D01, -D02 on re-issue; Admin can cancel
  with a reason), kl_do_checks (HBL surrendered or seaway, line DO received, out of charge), kl_issue_do and
  kl_do_board. Issuing also fills bookings.do_number / do_to / do_valid_upto, so the DO prints from the booking's
  Documents tab with main's document engine (no second DO template).

Screens:
- K06: a Release gate card on top of the booking's Documents tab (Kinetic NVOCC only). Admin: Approve release with
  reason (approves the staff request, or overrides directly) and Decline. Staff with DO desk or Documents ticks:
  Ask Admin to release. Unpaid invoice amounts show only to Admin and kl.amounts.view. "Mark released" on an
  issued HBL once open.
- K14 /bl: HBLs by stage (Drafts, With customer, Agent change asked, Approved, Released), the Release column from
  the gate, the agent change card (Approve as vN / Send back to agent, deciding main's bl_amendments approval) and
  the house manifest card per import vessel (Download IGM file, Mark as filed onto main's bls manifest fields).
  HBLs are still made on the booking's Documents tab, so "New HBL draft" opens NVOCC bookings.
- K15 /do: Arriving, Ready to issue, Waiting payment, Waiting documents, Issued; DO preview, Release check (tick the
  HBL, line DO and out-of-charge checks), Issue DO.

Questions for Siddharth:
10. The house IGM file: the ICEGATE flat-file layout is not in the pack. **Choice:** a CSV with one line per HBL as a
    placeholder; Kinetic types back the IGM no. and date with Mark as filed.
11. Release before payment: per document or per booking? **Choice:** per booking, as main's rule does (one approval
    opens the BL and the DO).
12. Customs out of charge: the mockup says "Not needed to issue". **Choice:** shown and tickable, not required.
13. main's unpaid_release_invoices() returns invoice totals to any signed-in user of the company. Kinetic screens
    call it only for amount readers; tightening it in the database would change RKS. **Choice:** left as is; say if
    it should check kl_sees_amounts() for Kinetic.
14. Who files the house IGM: shown as "Surveyor" (from the mockup); there is no setting for it yet.

## P6 Invoices and Zoho (K07)

- The invoices are main's RKS chain as is: Invoicing panel, Proforma → Tax Invoice (locked) → push to Zoho as draft →
  Accounts issue in Zoho → status and payment read back. Numbers come from allocate_invoice_number with the Kinetic
  series KLPF / KLINV / KLCN / KLDN per financial year. No second invoice screen was made.
- Zoho is per company. Kinetic has no Zoho connection, so the push already answers "Zoho is not connected for this
  company yet. Nothing was sent." The K07 Zoho card says the same and nothing else (placeholder until Kinetic's Zoho is
  connected in Settings).
- SQL **1007** (Kinetic NVOCC only): restrictive RLS so an invoice on a Kinetic NVOCC booking, and its lines, can be read
  or written only by Admin or the kl.amounts.view tick (the portal keeps its own published-invoice read).
  `kl_invoice_status(booking)` lists the booking's invoices with status, Zoho stage and paid, and no amounts, for anyone
  who may read the booking. `kl_zoho_state()` says whether Kinetic's Zoho is connected. RKS, Fedrex and KLF invoices
  are untouched. Before the policy: grepped functions reading `invoices` as invoker; only RKS-only functions and
  tracker_view (which does not read invoices) came up.
- Screen (booking Invoicing tab, Kinetic NVOCC only): chain stepper, Zoho sync card and "Rules on this tab" for
  everyone; the Invoicing panel, payments and detention-to-invoice only for Admin or the amounts tick (as well as the
  usual invoice ticks); others get a status-only list. The charge sheet and its rate total are sell rates, so they
  are Admin only on Kinetic NVOCC. Before 1007 is applied the stepper shows "not switched on yet".

Questions for Siddharth (P6):
15. KLF (freight forwarding) invoices under Kinetic stay on the RKS rules (invoice ticks only), not the amounts tick.
    **Choice:** left as RKS so KLF matches RKS exactly. Say if KLF should also need the amounts tick.
16. An invoice changed inside Zoho after issue: **Choice:** main's read-back as for RKS (status and paid only; the ERP
    never takes line changes back from Zoho; changes go through KLCN / KLDN).
17. "Payment read every 15 min" in the mockup: the read-back runs on main's existing schedule; the card shows the
    last read time instead of a fixed interval.

## P7 M&R (K12)

- SQL **1008** (Kinetic only): `mnr_estimates` (job number MR-0001 per company, box, depot, the booking whose turn it was,
  damage, charge to customer / agent / Kinetic, stage, version), `mnr_estimate_lines` (repair, code, hours, who pays; no
  money) and `mnr_estimate_line_costs` (one amount per line; only Admin and the kl.amounts.view tick read or write it).
  All writes go through functions: open a job, set lines, set an amount, send to Admin, decide (approve / ask the depot
  to revise / reject), repair passed, close by hand. The approval row (type `repair_estimate`, which main already has)
  carries line counts only. Approving from Approvals runs the same function, so the job moves either way.
- Opening a job on a box that came back empty records the "survey damaged" move, so the box is blocked for allocation.
  Repair passed records "repair passed" and the box is available again. Lines the user caused go to "To recover";
  a job charged to Kinetic, or with no user lines, closes as Kinetic's cost.
- Recovery: the booking's Invoicing tab shows "Repairs to recover" (Admin and Accounts) and puts one line per repair on
  the invoice editor, each starting "M&R MR-0007"; saving the invoice links the job, and paying it (Zoho read-back or
  Mark as paid) closes the job. A cancelled invoice frees the job again.
- The old Kinetic M&R page (mock repair jobs, fleet tab, cost sheet) is replaced by K12; its files are removed. The
  Container position report page stays and is linked from K12. The old `mnr_jobs` table is left as it is (empty).
- Approve is refused until every line has an amount, so Admin or Accounts price the estimate before Admin approves.

Questions for Siddharth (P7):
18. Who types the depot's amounts? The pack says staff see no M&R amounts, so **choice:** Admin or Accounts enter them
    line by line before approval; M&R staff type the lines only.
19. Approval bands (who may approve above an amount) are not in the pack. **Choice:** every estimate goes to Admin.
20. "Ask depot to revise" bumps the version and sends the job back to M&R; the old lines are replaced by the new ones
    (the approval history keeps the reason). Say if old versions must be kept line by line.
21. EIR photos: the depot's photos stay with the depot for now; K12 shows the EIR number. Uploading photos to the job
    can come later (main's mnr_damage_photos is tied to the old mnr_jobs).

## P8 Agency agreements and agent settlement (K16, K17, K18)

SQL: `1009_kl_agency_agreements_settlement.sql` + `1009_proof.sql` (not run; passes on the local copy).

- K16 Agency agreements (`/agreements`, Admin only): tabs Active, Ending in 30 days, Expired. Each agreement has a
  KL-AA-### number, a port, validity, currency, a local charges table (20'/40' rate or a tariff text, who collects,
  Kinetic's share), handling per box on Kinetic's own bookings, the D&D share, free days and the commission
  (percent of ocean freight, per box or per BL; canvassed bookings only or every booking at the port). Drafts can be
  changed and thrown away; Make active ends the running agreement the day before; New version copies an agreement as a
  draft; End early needs a reason. Two active agreements for the same agent and port cannot overlap (database rule).
- K17 Agent settlement (`/soa/nvocc`, reached from the SOA page by "NVOCC agent settlement", Kinetic only): one
  statement per agent and month, CODE-SOA-YYMM. Draft → Sent to agent → Confirmed or disputed → Finalised → Settled.
  "Add new bookings" picks up commission (canvassed bookings, ETD month) and the POD side (ETA month: freight collected
  by the agent, local charges, handling on own bookings). Lines with no rate, a tariff rate or another currency are
  marked red for the Admin to price; Send is refused while any line is red. D&D share and manual lines are typed.
  The agent's confirm or dispute is recorded per line; a dispute is answered or accepted (back to pending) and
  Finalise is refused while one is open. Record payment settles it. CSV and PDF on the detail page.
- K18 Agents (`/agents`, Kinetic only): tabs All / NVOCC agents / Forwarding agents / Both; columns Role, Ports,
  Agreement (number and end date), Portal users, Boxes at port, and Open NVOCC SOA for Admin only. Admin sets the role
  on the row. RKS and Fedrex see the same Agents page as before.
- Bookings get "canvassed by" (an agent who brought the booking); set by staff who can change NVOCC bookings.
- Money: every agreement and statement table is readable only with `kl_sees_profit()` (Admin); all writes go through
  Admin-only functions. Staff never see commission, agent share or the SOA.

Questions for Siddharth (P8):
22. The pack puts agreements on the RKS SOA engine (`soa_agreements`, `soa_months`, `soa_lines`). On the live database
    `soa_agreement_on()` picks any agreement for an agent, port and day, and Kinetic's KLF jobs already use the RKS SOA.
    An NVOCC agreement there would be picked up for KLF jobs, and `soa_lines` needs a USD billed amount and RKS
    sections. **Choice:** Kinetic-only tables beside it (`kl_agency_agreements`, `kl_settlements`, ...), same steps and
    look as the RKS SOA. Say if they must be merged later.
23. Charges in another currency (for example the DO fee in AED on a USD statement) are marked red and the Admin types
    the converted amount. No exchange-rate table is used, since staff must never enter rates.
24. Destination detention comes from the agent's report, so the Admin types it as a "D&D share" line; Kinetic's share
    is worked out from the agreement.
25. Commission is counted in the ETD month, the POD-side lines in the ETA month. Say if both should use one date.
26. Uploading the signed agreement is a placeholder (the file name is kept); storage comes later.
27. The agent's confirm or dispute from the agent portal comes in P9; until then the Admin records the agent's answer.

## P9 Portals P01–P04 (SQL 1010)

- One portal address as before. When a portal user signs in, the portal asks the database who they are
  (`kl_portal_me`). A Kinetic customer or agent gets the Kinetic portal; RKS and Fedrex portal users, and everyone before
  1010 is applied, get the existing portal unchanged.
- Customer (P01 My bookings, P02 booking detail): KPIs Active bookings, Waiting for you, Boxes with you, To pay; a
  bookings table with "Your next step" (Approve HBL draft, Pay to get the DO, Request the DO); Request a booking (no
  prices); booking detail with progress steps, invoices (only locked or published ones), the delivery order card, and
  boxes with free days and "If late: USD x per day from date" (the first detention rate, as printed on the CRO). Tabs
  Invoices (CSV as "Download statement"), Documents (existing uploads), Boxes with me.
- Agent (P03 Boxes at my port, P04 My statement): boxes at the agent's ports with status in plain words, free days left
  and "Move not matched"; Report a gate move (EIR name needed for gate-in empty, gate-out full and gate-out empty;
  depot needed for gate-in empty); Booking requests; HBL changes; Statements with Agree / Dispute per line, Add a note,
  Withdraw dispute, Confirm statement, CSV and PDF.
- Every portal action is a request on Approvals (Portal block): `portal_si`, `portal_vgm`, `portal_bl_approve`,
  `portal_bl_change`, `portal_waiver`, `portal_do_request`, `portal_payment_proof`, `portal_gate_event`,
  `portal_survey`, `portal_soa_dispute`, `portal_soa_confirm`, `portal_hbl_change`, plus `booking_request`. They are
  decided by one function, `kl_decide_portal_request`: accepting a gate move records the container event (and the survey
  when a condition was given); accepting an HBL approval marks the HBL approved; accepting a booking request makes the
  booking; rejecting a dispute sends the reason to the agent as Kinetic's reply. Waiver and statement-dispute requests
  are Admin only and sit in the Money block; payment proofs need the amounts tick.
- Money: portal payloads drop any key that looks like an amount, rate, price, sell, buy, total, cost, profit, margin,
  commission, rebate or tariff. The customer sees only what they owe on their own invoices; the agent sees only their own
  statement once sent. Nothing shows sell, buy, rebate or profit.

Questions for Siddharth (P9):
28. Deciding a portal request needs Admin, or the "Portal requests" tick. The shared approvals rule on the live database
    also needs the person to be an Approver, so staff need both the tick and the Approver flag. **Choice:** keep the
    shared rule.
29. An agent's booking request has no customer on Kinetic's books (the booking needs one), so accepting it fails until
    the Admin makes the booking by hand and rejects the request with the booking number. Say if agents should pick
    from a customer list instead.
30. Payment proof and EIR files: the portal records the file name; the file itself goes through the existing customer
    uploads or by email for now (placeholder).
31. Download HBL is not on the portal yet: the draft goes by email as today (placeholder).
32. Statements show on the agent portal from the moment the Admin sends them (no separate publish step).
33. The agent's agree or dispute is recorded on the line straight away, with an Approvals row for each dispute and for
    the confirm, so the Admin sees it in one place.
34. Most other requests (SI, VGM, DO, HBL change) are records for staff: accepting closes the request; staff do the
    work on their own screens. Say if any should change data on accept.
35. A dispute "approved" means the Admin re-prices the line on the statement; "not accepted" sends the reason back.
36. The customer sees their own first detention rate (as on the CRO) on the booking. Say if that should be hidden.
37. Portal users cannot withdraw a request they sent; they ask Kinetic. Say if a Withdraw button is wanted.

## P10 Box balance and leasing (K11, SQL 1011)

- `/fleet/balance`, Admin only, reached from Fleet by "Box balance and leasing". Tabs Plan and Leases.
- Plan: by port (and a size filter), Available today, Due back in 14 days, Booked to go out, Balance and a
  Suggestion. Due back counts empties waiting for survey, import boxes discharged or with the consignee at that port,
  empty moves arriving in the 14 days and leases out ending in the 14 days. Booked out counts boxes still to be picked
  up for NVOCC export bookings with an ETD in the 14 days. A short port is matched with the port that has the most of
  the same size to spare ("Receive 6 × 20' from Nhava Sheva" / "Send 6 × 20' to Mundra"); with none to spare it says
  to lease in or ask an agent. "Record move" on a Send line opens the empty-move form with both ports filled.
- Empty move (decision 4): no booking and no number. Each box gets a depot move: `repo_out` (available → on vessel)
  when the Admin marks it sailed, `repo_in` (→ available at the new port) when it arrives. Slot cost per box, its
  currency and exchange rate (typed by the Admin), depot and haulage give the cost of the move.
- Leases in and out: KL-LI-001 / KL-LO-001 numbering, who with, size, boxes agreed, per day, dates, port. On-hire a box
  (a new number joins the fleet here, ISO check digit checked, the per diem goes into the Admin-only hire-cost table),
  off-hire it, lease a box out and take it back (it comes back as an empty waiting for survey). A lease ends once no
  box is on it. Cost to date = days on hire × per day.
- Lease and empty-move moves are recorded only here, never from the free depot-move form, so the lease and the move
  always match the box. The P0 "being built" placeholder screens are gone (this was the last one).
- Money: every K11 table is readable only with `kl_sees_profit()`; staff with the fleet and amounts ticks are refused.

Questions for Siddharth (P10):
38. "Due back in 14 days" counts every import box discharged or with the consignee at the port, without guessing the
    return day. Say if it should use the free-days end date instead.
39. "Ask Gulf Star for backhaul" in the mockup is the agent's call; the suggestion only says "lease in or ask an
    agent" when no port has spare boxes of that size.
40. The cost of a move is worked out in rupees with the exchange rate the Admin types on the move; it is not posted to
    accounts. Say if it should become a vendor bill.
41. Lease per diem is not billed automatically (no lessor invoice or lessee invoice is made). Say if Kinetic wants a
    monthly lease statement.

## P11 Home, approvals, users and roles, reports (K01, K21, K20, SQL 1012)

- Home (K01) for Kinetic replaces the RKS ops home there. Admin: greeting, things that need someone today, KPI tiles
  (available, with shipper or on water, in M&R, detention running), "Needs you today" (pending approvals, agency
  agreements ending in 30 days, ports short of boxes), fleet by port, and two Admin-only money cards ("This month",
  "D&D and M&R money"). Staff: their list today, bookings by step, boxes past free days (days only; amounts only with
  the amounts tick). Data comes from 1012 (kl_home_fleet, kl_home_steps, kl_home_money), 1002 and 1005; each card shows
  "not switched on yet" until its SQL is applied.
- Hazardous bookings (1012): main already raises a `hazardous_cargo` approval for every Haz booking. 1012 adds, for
  the Kinetic tenant only, a gate that refuses issuing the CRO or the House BL while that approval is pending or
  declined, links the approval to the booking, and lets staff ask again after a decline (`kl_request_haz_approval`).
  The payload holds the booking, UN number and IMO class only, never an amount. RKS and Fedrex are untouched.
- Approvals (K21) for Kinetic: one table. Admin tabs Waiting / Decided today / All; Decide opens the full request card
  under its row, with the same decision rules as before. Staff see "My requests" (Waiting / Decided) with the decision
  chip. New type names: Hazardous booking, BL release before payment, M&R estimate, D&D waiver, Agent HBL change,
  Portal booking request, Portal waiver request, Agent statement dispute.
- Users and roles (K20): on a Kinetic person's ticks, "Start from a preset" (Ops, Docs, Accts, MNR, Sales) adds the
  preset's ticks after a confirm; ticks they already have stay; Admin-only keys are never added. "What each role can
  see" (spec section 5) sits under the Permissions tab, read only, with the Kinetic rows marked. Docs and MNR presets
  now include recording equipment moves, as the matrix says.
- Reports: Kinetic gets an "NVOCC" tab in Reports: volume by month, lane, customer or agent (counts and boxes), booking
  steps, fleet by port, boxes on the free-days clock (days; amounts only with the amounts tick), M&R jobs by stage, and
  "Money this month" for Admin only. Every CSV is logged and money columns are dropped for anyone who may not export them.

Questions for Siddharth (P11):
42. There is no exchange-rate table, so Home and Reports show money per currency (USD and INR on separate lines), not
    one rupee total. Say if Kinetic wants a monthly rate to convert.
43. The Kinetic Home no longer shows the Freight FWD (KLF) home underneath (it greeted twice); there is a link to KLF
    jobs instead. Say if KLF numbers should be on the Kinetic Home.
44. Bookings have no owner field, so a staff member's "Your list today" shows every open booking with a step due, not
    only theirs. Say if bookings should get an owner.
45. There is no pre-alert record, so the "pre-alert" step reads "Sailed, BL not released".
46. The spec's `dnd_override` approval type is not built; D&D waivers cover the case today. Say if an override that
    changes free days (rather than waiving days) is needed.
47. "Detention waived" on Home and Reports shows days and the number of waivers, not an amount (waivers store days).
48. Rebate on the month money card is any booking charge whose name contains "rebate". Say if rebates should have their
    own charge type.
49. After a declined hazardous approval, staff ask again from the booking; the gate stays shut until an Admin approves.

## KR1 Kinetic = RKS, round 2: security and shell (16 Dec, SQL 1260–1262)

Inventory: `Kinetic_Docs\KR0_INVENTORY.md`. PM 13 answers approved by Ameya on 16 Dec.

**Security (1260, 1261).** Every RLS policy that read `is_rks_tenant(...)` now reads `ff_rules_tenant(...)` (RKS and Kinetic).
RKS is unchanged, because for RKS the two functions give the same answer. Fedrex is unchanged too.
The copy `_policies_1260_before` is what the undo restores from. `set_grant` now refuses profit and agent-buy boxes for Kinetic staff, and `fin_gate` and `fin_staff_tenant` open Finance to Kinetic staff by their Finance ticks.
`access_new` and `my_access` needed no change, because the `kl_tenant()` branch already covers Kinetic.

**Separate masters (PM answer 5).** Kinetic logins now read only Kinetic rows in sea_ports, sea_port_terminals, vessels,
vessel_voyages, cfs, empty_depots, surveyors, vendors, portal_accounts, login_history and client_errors. Kinetic has its own rows in all of them.
What Kinetic stops seeing: 22 RKS sea ports, 12 RKS vessels, 1 RKS voyage and 1 RKS CFS.
One Kinetic test booking (KLF2627000001) points at RKS's vessel "TBA". That is for KR7.
Masters where Kinetic has **no** rows of its own: lifecycle_steps (RKS 233, Kinetic 0), fx_rates, employees, leave_requests and rate_cards. Nothing was copied; PM is asking Ameya.
The reverse also holds: RKS has no rows of its own in air_ports, icds, package_types, units_of_measurement, empty_depots, surveyors and sea_port_terminals.
RKS reads Kinetic's rows there through "shared master readable". That was left alone, because changing it would change RKS.

**Shell (1262 and front end).**
- Menu and profile menu: as on RKS, except that Approvals stays for Kinetic.
- Settings: company settings only, with the tabs Bin and year close, Workbook library and Problem reports. The old addresses `/admin/safety` and `/admin/database` redirect there.
- `/my-settings`, Report a problem, the Customer portal requests link and People and Permissions are as on RKS.
- People list: as on RKS, without Salary. Kinetic keeps `/hr`.
- Topbar: no "Admin view" badge.
- Home: the RKS Home, with the NVOCC section (`KlHome embedded`) below it.
- Go-live tools for Kinetic run on Kinetic rows only, with the code KL.
- Purchase invoices: a separate Kinetic series `kl_pi`, numbered `KLPI<FY><6 digits>`.
