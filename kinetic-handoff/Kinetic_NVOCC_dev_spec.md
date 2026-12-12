---
title: "Kinetic Line NVOCC module: developer spec"
subtitle: "Draft for Ameya · 10 Dec 2026 · v1"
---

# 1. What this is

Kinetic Line runs its own container fleet (NVOCC) and also does freight forwarding. RKS Global runs forwarding only. Both live in the same ERP (www.shippingdesk.in, Supabase project Kinetic-ERP-Mumbai, tenant per company).

This spec covers what Kinetic needs on top of what the app already does:

- NVOCC bookings on Kinetic's own boxes (KLNVO series), with CRO, pick-up, BL, manifest and DO.
- A fleet board where box status comes only from recorded moves.
- Free days and detention (D&D) per box, billed once.
- M&R estimates approved by Admin.
- Agency agreements with NVOCC agents at overseas ports, and a monthly agent settlement (SOA).
- A customer portal and an agent portal that only ever raise requests.
- The KLF tab: freight forwarding for Kinetic, identical to RKS.

**Hard rule, same as RKS:** staff never see sell, buy, rebate, profit, margin, agency commission or SOA. This is enforced in the database (RLS), not only hidden in the UI.

## What is in the pack

| Item | Where |
|---|---|
| This spec | `Kinetic_NVOCC_dev_spec.pdf` |
| Mockups, 33 screens (Admin and staff views, 4 portal screens) | Figma file tO83zIz4oBefqzKkoLXlbW, `mockups/` PNGs, `mockups/Kinetic_mockups_all_frames.pdf` |
| Process flow, every step with its screen | `flow/Kinetic_NVOCC_process_flow.pdf`, diagram `flow/kinetic-nvocc-process-flow.png` |
| SQL drafts (not applied anywhere) and a local test run | `sql/` (README inside) |
| TypeScript types and helpers that mirror the SQL | `code/kinetic-domain.ts` (+ test) |
| Test checklist, build order, portal RPC outline, decisions and data issues | `docs/` |

## Markers used on the mockups and here

- **Admin only** (teal badge): the block is not sent to any other role.
- **Decided** rules: Siddharth settled the open points on 11 Dec 2026. Section 13 lists them. Each is still a row in `kl_settings`, so a later change should not need a code change.

# 2. Reuse first

| Area | Reuse from RKS | New for Kinetic |
|---|---|---|
| KLF freight forwarding | Everything: bookings, documents, invoices, Zoho, SOA, roles. Kinetic already has `ff_rks_rules = true` | KLF series only. A KLF job can point at a Kinetic box (K19 shows "On a Kinetic box") |
| Invoices, CN, DN, proforma | Invoice screens, editing lock, Zoho push once as draft, read back | KLINV, KLPF, KLCN, KLDN series (already in company_settings) |
| Roles page | The same Users and roles page and access ticks (`access_catalogue`, `access_grants`, `can()`) | 7 new Kinetic ticks (section 6) |
| Approvals | `approvals` table and page | New approval types (section 6) |
| SOA engine | `soa_months`, `soa_lines`, `soa_agreements`, `soa_agreement_rates`, `soa_agreement_dd` | Extra columns for agency agreements (section 10) |
| Portals | `portal_kind()`, `portal_party_id()`, `portal_agent_id()`, `booking_requests` | Portal RPCs (section 11) |
| Containers master | `containers` table | Fleet status, events, location columns (section 7) |

Do not copy the RKS screens for KLF. Use one code path with company settings, or the two will drift.

# 3. Numbering

Every document number is `PREFIX + FY + 6 digits`, e.g. `KLNVO2627000214`. FY runs April to March (`fy_code()` gives `2627` for Apr 2026 to Mar 2027). Every series restarts at 000001 on 1 April. Numbers come from `next_document_number()` via `kl_next_no(prefix)`; never compute max+1.

| Prefix | Document | Notes |
|---|---|---|
| KLNVO | NVOCC booking | Live sequence `nvocc_booking`, at 31 for 2627 |
| KLMTD | House BL | Own series, kept from the live `nvocc_bl` counter (at 19). Not the booking number; the HBL row links to the booking |
| KLF | Freight forwarding job | New sequence |
| KLPF | Proforma | |
| KLINV | Tax invoice | Two rows exist (2627 and ALL, both at 5). Confirm which one the invoice code reads |
| KLCN / KLDN | Credit / debit note | Only way to change an issued invoice |
| CRO | `<booking>_CRO_<qty>X<size>` | e.g. `KLNVO2627000214_CRO_4X20`; a change after sending makes version 2 |
| DO | `<booking>-DO<n>` | |
| M&R | `MR-0007` style job number inside the estimate | |
| Agreement | `KL-AA-007` | |
| Agent SOA | `GS-SOA-2611` (agent code, year, month) | |

The booking number is given on save; the form shows the next number as a hint only.

# 4. Booking statuses

Booking status is **computed**, never typed (`kl_booking_status()`). It shows the furthest milestone reached; the tracker on K04 shows each milestone separately, so order does not matter.

Booked → CRO issued → Empty out → Gated in → BL approved → Sailed → BL released → Arrived → Delivered → Empty returned → Closed.

Hold and Cancelled sit on top of any status. Hold is Admin only and needs a reason. Cancel rules are in section 14 (edge cases 5 to 7).

Booking type: `cargo` only (export, import, cross trade). Empty repositioning is not a booking: each empty move is a depot move on the box (`container_events`). Direction: Export or Import. Cargo class: General, Hazardous, Reefer, OOG.

# 5. Roles and what each one sees

Same page and matrix as RKS (K20). Admin rows cannot be unticked.

| Area | Admin | Ops | Docs | Accts | MNR | Sales |
|---|---|---|---|---|---|---|
| Bookings (no money) | ✓ | ✓ | ✓ | ✓ | | ✓ |
| Sell, buy, rebate rates | ✓ | | | | | |
| Profit | ✓ | | | | | |
| SOA and agent settlement | ✓ | | | | | |
| Agency agreements and commission | ✓ | | | | | |
| D&D and M&R amounts | ✓ | | | ✓ | | |
| Invoice amounts | ✓ | | | ✓ | | |
| Record equipment moves | ✓ | ✓ | ✓ | | ✓ | |
| Approve M&R, waivers, release before payment | ✓ | | | | | |
| Change master data, decide approvals, users | ✓ | | | | | |

Two levels of money in code:

- `kl_sees_profit()` = `is_admin()`. Not tickable. Covers sell, buy, rebate, profit, margin, commission, agreements, SOA, lease rates.
- `kl_sees_amounts()` = Admin, or the `kl.amounts.view` tick (Accounts preset). Covers invoice totals, D&D amounts, M&R amounts. Never profit.

**Fields the API never sends to non-Admin:** sell, buy, rebate, profit, margin, commission, agent_share_pct, per_diem, quoted_sell, sell_amount, buy_amount, soa_net, lease_rate. To non-Accounts staff also: invoice_total, tax_total, dnd_amount, mnr_estimate_total, labour_amount, material_amount. `code/kinetic-domain.ts` has the list and `stripMoney()`.

RLS works on rows, not columns or jsonb keys, so every amount staff must not see lives in its own table (the live `booking_charges` table already follows this). Exports (CSV, PDF) must go through the same API, not straight to tables.

# 6. Access ticks and approvals

New rows in `access_catalogue` (company `kinetic`, sort 901 to 907):

| Key | Kind | Gives |
|---|---|---|
| kl.fleet.view | view | K08, K09 |
| kl.equipment.use | use | Record moves (K10), pick-up (K05) |
| kl.dnd.view | view | K13 days and slabs |
| kl.amounts.view | view | Invoice, D&D, M&R amounts (Accounts) |
| kl.portal_requests.use | use | Accept or reject portal requests (non-money) |
| kl.bl_manifest.view | view | K14 |
| kl.do_desk.use | use | K15 (issue DO when paid) |

Approval types (`approvals.entity_type`). Staff can ask, only Admin decides, except portal requests that are not about money.

| Type | Tab on K21 | Raised by |
|---|---|---|
| hazardous_booking | Documentation | Booking with hazardous ticked |
| release_before_payment | Money | BL release or DO while unpaid |
| mnr_estimate | MNR | M&R staff after the depot estimate |
| dnd_waiver, dnd_override | Money | Staff or customer portal |
| agent_hbl_change | Documentation | Agent portal |
| portal_si, portal_vgm, portal_bl_approve, portal_bl_change, portal_do_request, portal_payment_proof | Portal | Customer portal |
| portal_gate_event, portal_survey, portal_soa_confirm, portal_hbl_change | Portal | Agent portal |
| portal_waiver, portal_soa_dispute | Money (Admin only) | Portals |

A decision that overrides a rule needs a reason. Approval payloads must never carry amounts, because staff can read them.

# 7. Fleet and container moves

## Statuses

`available`, `empty_out`, `full_in`, `on_vessel`, `in_transshipment`, `discharged`, `full_out`, `empty_returned`, `damaged`, `off_hire`, `total_loss`, `hold`, `leased_out`.

K08 groups them into tiles: Available · Out with customer (empty_out, full_out) · Laden at port (full_in, discharged) · On water (on_vessel, in_transshipment) · M&R (empty_returned, damaged) · On hold · Leased out · Out of fleet (off_hire, total_loss).

## Moves (events)

Status only changes by inserting a row in `container_events`. A check trigger validates it; an apply trigger updates the box. No screen writes `containers.status` directly any more (the old text column is kept in step for old screens).

| Event | From → to | Admin only | Needs booking |
|---|---|---|---|
| on_hire | new → available | ✓ | |
| gate_out_depot | available → empty_out | | ✓ |
| cancel_pickup | empty_out → empty_returned | | |
| gate_in_port | empty_out → full_in | | ✓ |
| load | full_in → on_vessel | | ✓ |
| ts_discharge / ts_load | on_vessel ⇄ in_transshipment | | ✓ |
| discharge | on_vessel → discharged | | ✓ |
| gate_out_port | discharged → full_out | | ✓ |
| gate_in_depot | full_out or discharged → empty_returned | | |
| survey_sound | empty_returned → available | | |
| survey_damaged | empty_returned → damaged | | |
| repair_passed | damaged → available | | |
| lease_out / lease_return | available → leased_out → empty_returned | ✓ | |
| off_hire | available, damaged, empty_returned → off_hire | ✓ | |
| total_loss | any → total_loss | ✓ | |
| hold / release_hold | any → hold → back to the status before | ✓ | |

Validation on every move:

- The move must be allowed from the current status.
- No future time (more than 1 hour ahead).
- No time earlier than the box's last move.
- Booking taken from the box if not given; refused if needed and missing.
- A held or written-off box cannot be held again.
- Only the latest move can be cancelled (`kl_cancel_last_event`, reason required). Cancelling a pick-up frees the box from the booking.

## Container number

ISO 6346 check digit on insert or number change (`iso6346_valid`). Spaces and case are ignored and the number is stored upper case without spaces. Display as `KLNU 200136 1`. A number not in the fleet master is refused on a KLNVO booking (allowed only as a lease-in on-hire).

## Pick-up rules (`kl_pickup_box`)

- Booking not on hold or cancelled.
- Box is `available`.
- CSC valid. Today no box has a CSC date, so this only warns until `csc_missing_blocks` is turned on.
- Reefer needs a valid PTI.
- A live CRO exists and is in date.
- The CRO quantity for that size is not exceeded.
- One open booking per box (unique index on `booking_containers`).

## Size and class

`20 FT` + `HD` → `20GP`; `REF` → `RF`. Standard class: GP, HD, HC. Special: REF, RF, RH, OT, FR, FL, PL, TK.

# 8. Free days and detention (D&D)

**Clock.**

- Export: from `gate_out_depot` to `gate_in_port`.
- Import: from discharge to `gate_in_depot`.
- Calendar days at that port, start day counted.

**Default tariff** (the one printed on the CRO today), USD per box per day.

- Export: slab days count after the box's free days.
- Import (decided 11 Dec): slab days count from discharge on the tariff's standard free days (7 standard, 5 special). The 1st week is days 8–14 for a standard box. Extra free days given to a customer do not restart the slabs: with 14 free days, billing starts on day 15 at the 2nd week rate.

| Class | Free days | Days 1–7 | 8–14 | 15–21 | 22–28 | 29+ |
|---|---|---|---|---|---|---|
| Standard 20' / 40' | 7 | 30 / 60 | 40 / 80 | 60 / 120 | 75 / 150 | 90 / 180 |
| Special 20' / 40' | 5 | 75 / 150 | 100 / 200 | 125 / 250 | 150 / 300 | 200 / 400 |

Customer overrides (free days or rates) are per customer, direction and class, with dates. Agreement free days at the POD come from the agency agreement.

**Billing.**

- `kl_raise_detention` bills from the day after the last billed day up to a date, as a KLINV invoice.
- A database exclusion constraint makes it impossible to bill the same day twice (interim and final bills are safe).
- Waivers go through approvals (Admin).

**Who sees what.** Ops sees days and slabs only. Accounts and Admin see amounts. The customer sees days, free days left, the first charge date and the first rate (P02), never the full tariff.

Example (tested): export box out 28 Nov, gated in 9 Dec = 12 days, 7 free, 5 chargeable × USD 30 = USD 150.

# 9. M&R

1. A survey at the empty return marks the box sound or damaged.
2. Damaged opens an estimate with the depot's lines: location code, component, damage code, repair code, hours, and responsibility (user or owner).
3. Lines are visible to M&R staff. Labour and material amounts sit in a separate costs table that only Admin and Accounts read.
4. MNR sends the estimate to Admin (approval without amounts).
5. Admin approves or rejects. Approval moves the job to repair.
6. Repair passed moves the box back to available. User lines are billed to the customer (KLDN or KLINV); the customer can dispute through the portal.

Stages: open → waiting_approval → in_repair → to_recover → closed. `mnr_jobs` is empty for every tenant today, so M&R can start clean.

# 10. Agency agreements and agent settlement

NVOCC agents handle Kinetic's boxes at their port, collect local charges, may canvass bookings, and earn agency commission. Forwarding agents work on KLF jobs as at RKS. An agent can be both. Agent master: same table as RKS, plus role and ports covered.

**Agreement (K16, Admin only).** Built on the live `soa_agreements`, `soa_agreement_rates` and `soa_agreement_dd`. Fields:

- Agent, ports, validity dates, currency, signed copy.
- Roles: forwarding, port agent, canvassing.
- Commission basis and rate, set per agreement (no global default): % of ocean freight, flat per box or per BL, on canvassed bookings or all bookings at the port.
- Local charges per head: who collects, agent share %.
- Free days at POD and Kinetic's share of D&D collected.
- Payment terms.

Only one active agreement per agent, port and date (exclusion constraint).

**Monthly settlement (K17, Admin only).** Lines are posted by events, each with a unique event key, so nothing is typed twice:

- Commission when the booking sails.
- Local charges share when collected.
- D&D share when billed.
- Handling per box moved.
- Agent invoices entered by Admin.

If no agreement covers the port and date, the line is posted with no rate and flagged red; it is never billed at zero.

Admin finalises the month, then publishes it to the agent portal. The agent can confirm or dispute line by line; disputes go to Admin.

# 11. Portals

Portal users never read or write tables. They call RPCs (`sql/007`, outline in `docs/portal_rpcs.md`). Every action creates an approval; staff accept on K21. A gate move reported by an agent goes through the same move rules when accepted.

| Screen | Who | Shows | Can ask for |
|---|---|---|---|
| P01 My bookings | Customer | Their bookings, status, ETD/ETA, open requests | New booking request, SI, VGM, BL approval or change |
| P02 Import booking and DO | Customer | Invoices to pay, DO status, boxes and free days left | Payment proof, DO request, waiver |
| P03 Boxes at my port | Agent | Kinetic boxes at their port, last move, days since | Report a gate move with EIR, survey, HBL change |
| P04 Monthly statement | Agent | Published SOA months only | Confirm, dispute a line |

Quotes stay outside the ERP for now (decided 11 Dec; may come later).

# 12. Screens

Each screen has an Admin frame in the mockups; where staff see it differently there is a staff frame next to it.

**K01 Home.**

- Admin: "Needs you today" (approvals and risks), boxes per port with need in 14 days, this month's money and D&D/M&R money (Admin only).
- Staff: "Your list today", bookings by step (counts only), boxes past free days (days only).

**K02 NVOCC bookings.** Tabs: All, Export, Import, Cut-off this week, On hold, Closed. Test bookings are not counted. Staff list has no money columns.

**K03 New NVOCC booking.** Type: Export, Import, Cross trade. Fields:

| Field | Type | Rule |
|---|---|---|
| Customer (bill to) | party, from Zoho contacts | Required; KYC must be done to confirm |
| Shipper, Consignee | party | Required |
| Agent at POD | agent | Required; shows the agreement valid on ETD |
| POL, POD | port (UN/LOCODE) | Required |
| Final place of delivery | place | |
| Carrier, Vessel and voyage | master | Required |
| Carrier booking no. | text | |
| SI, VGM, gate cut-off; ETD, ETA | datetime | ETA after ETD |
| Commodity | text | Required |
| HS code | text | 6 to 8 digits |
| Gross weight per box | kg | Within the box's max gross |
| Equipment | qty × size/type | Required |
| Box owner and free days at POL | locked | From the tariff |
| Hazardous | toggle | Asks class, UN no., MSDS; needs Admin approval before CRO and BL |

Side cards: Rates (Admin only: ocean freight sell, slot cost buy, rebate, local charges, agency commission) and "Checks before saving". A draft can be saved with checks open.

**K04 Booking overview.** Tabs: Overview, Containers & CRO, Documents & BL, Invoices, Rates (Admin only), Activity. Parties, routing and cargo, free days.

- Admin: money card (sell, buy, rebate, commission, profit; FX typed on the invoice) and the release rule.
- Staff: "What you can do here".

**K05 Containers & CRO.**

- CRO name, depot, released to, valid till, free days, status. One CRO per depot.
- Sent by email to the depot and transporter, and logged.
- Allocation offers boxes that are available, sound and at the POL depot.
- Changing a box after the CRO is sent reissues it as version 2.
- Staff see this tab as Admin does (no money on it).

**K06 Documents & BL (booking tab).**

- House BL: number, issued by, print mode, customer approval version, MBL.
- Documents received (SI, VGM, shipping bill).
- Release gate: original BL and DO locked until the invoice is paid. Staff see "Ask Admin to release"; Admin approves with a reason.
- House IGM and manifest block.

**K07 Booking invoices.** RKS chain: proforma → tax invoice → Zoho.

- Zoho sync card: pushed, issued in Zoho, Zoho number, payment read every 15 minutes.
- Changes only by credit or debit note.

**K08 Fleet.** Tiles by group, per port; filters; every box in exactly one state.

**K09 Container detail.**

- Box details (type, tare, max gross, CSC, owner, last survey, current booking) and move history.
- Free time.
- Detention so far: amounts for Admin and Accounts only; staff see days.
- "This box this year": revenue and cost, Admin only.

**K10 Depot moves.**

- Record a move: container, move, depot, date and time, EIR no., truck, booking found from the box, sound or damaged.
- Upload a depot file.
- Exceptions list: moves saved but not applied until someone clears them.
- Damaged opens an M&R job and blocks allocation.

**K11 Box balance and leasing (Admin).** Shortfall by port in the next 14 days; an empty move is recorded as depot moves on each box (no booking); leases in and out.

**K12 M&R.** Tabs: Open, Waiting approval, In repair, To recover, Closed. Estimate lines show amounts to Admin only; staff see repair, code, hours.

**K13 Free days and D&D.** Tabs: Running, Export origin, Import destination, Waivers, Tariffs.

- Admin and Accounts see rates and "Raise selected".
- Staff see days and slabs only.
- Import clock: from discharge, slabs on the standard free days (setting `import_dnd_start`).

**K14 BL and manifest.**

- Tabs: Drafts, With customer, Agent change asked, Approved, Released, Manifests.
- Agent change asked shows a version diff (v2 vs asked).
- House manifest for import: house BLs, line IGM no., file built in ICEGATE format, filed by the surveyor; Kinetic records the IGM no., date and item no.

**K15 DO desk.**

- Tabs: Arriving, Ready to issue, Waiting payment, Issued.
- DO preview (number, to terminal, deliver to, boxes, free days till).
- Release check is the same gate as the BL release.

**K16 Agency agreements (Admin).** List plus detail (section 10).

**K17 Agent settlement (Admin).** Month statement built from bookings and the agreement, disputes from the portal, settlement total, Finalise, PDF.

**K18 Agents.** Tabs: All, NVOCC agents, Forwarding agents, Both. Agent master with role, ports, agreement, portal users, KYC.

**K19 Freight FWD (KLF).** Same list and screens as RKS Bookings, KLF series. Tab "On a Kinetic box". Staff view has no money.

**K20 Users and roles.** Same as RKS, with Kinetic rows added (section 5).

**K21 Approvals.**

- Admin: waiting, decided today, all; type, what, asked by, when, decide.
- Staff: "My requests" with decisions.
- Amounts in a request show only what the asker may see.

**P01 to P04.** Section 11.

Sample container numbers on some mockups (for example KLNU 200136 5) are illustrative and fail the check digit; the code validates real numbers.

# 13. Decisions (settled 11 Dec 2026)

| # | Decision | Decided |
|---|---|---|
| 1 | Agency commission basis | Set per agency agreement; no global rule |
| 2 | Import detention | From discharge; slabs count on the tariff's standard free days (1st week = days 8–14). Extra free days do not restart the slabs: 14 free days means billing starts at the 2nd week rate. Export unchanged |
| 3 | Who issues HBLs | Mumbai issues every HBL; an agent's change is a request, approved as a new version |
| 4 | Empty repositioning | Not a booking type; depot moves on each box |
| 5 | House IGM | The surveyor files it; the ERP builds the file and Kinetic records IGM no., date, item no. |
| 6 | Quotes in the ERP | No, for now |
| 7 | Credit limits | None |
| 8 | FX | Typed per invoice (default; not answered) |
| 9 | HBL no. = booking no. | No; HBL keeps its own KLMTD series |
| 10 | 330 boxes typed HD | Treated as 20GP (default; not answered) |

Data issues in the live database (container statuses in free text, 4 bad numbers, 4 off-hire boxes reading Loaded Full, HD type, no CSC dates) are listed in `docs/decisions_and_data.md`.

# 14. Edge cases and sync risks

The 23 edge cases and 13 sync risks from the process flow, each with its screen and how it is tested, are in `docs/test_checklist.md`. Highlights that change the data model:

- Short-shipment and split make a new KLNVO booking; invoices stay where raised.
- Merge only before BL issue and before any tax invoice.
- Cancel after pick-up is blocked until every box is back.
- Cancel with invoices is blocked until a KLCN clears them.
- An issued HBL is a snapshot. Any change makes a new version with Admin approval; charges change only by KLCN or KLDN.
- Zoho is the GST master: push once per KLINV number, read back, never overwrite.
- Two users editing one booking: editing lock with the user's name, as invoices already have.
- Dates abroad are stored as the port's local date.

# 15. Database changes (drafts in `sql/`)

Written against the live schema as read on 10 Dec 2026 (read only). Not applied anywhere. Dry-run on a local Postgres 16 copy of the tables they touch: 70 of 70 checks pass, and files 001 to 008 are safe to run twice. Every change is gated by `kl_settings.kinetic_rules` for the tenant, so RKS and Fedrex are untouched.

| File | Adds |
|---|---|
| 001 | `kl_settings`, `kl_sees_profit()`, `kl_sees_amounts()`, `kl_next_no()`, booking number trigger, HBL number from its own KLMTD counter, new series rows |
| 002 | Fleet status and location columns on `containers`, `container_status_transitions`, `container_events` with check and apply triggers, cancel latest move, ISO check |
| 003 | `bookings.booking_type`, CRO columns, `booking_containers`, `kl_pickup_box()`, `kl_attach_import_box()`, `kl_booking_status()` |
| 004 | `dnd_tariffs` and slabs (seeded), customer overrides, `kl_box_clock()`, `kl_dnd_amount()`, `dnd_billing` with no-overlap constraint, `kl_raise_detention()` |
| 005 | `mnr_estimates`, lines, costs (Admin and Accounts), send and decide |
| 006 | Agency columns on the live SOA tables, `bookings.canvassed_by_agent_id`, `kl_post_soa_line()`, `kl_post_commission()` |
| 007 | Portal RPCs |
| 008 | Access ticks, restrictive Admin-only policies on SOA tables, `container_hire_costs`, notes on 4 leak points |
| 009 | Preview mapping of the 344 live boxes to the new statuses (update commented out) |
| 010 | Sample data, local only |

Before applying on a Supabase branch:

- Check the `bls.status` and `bls.lifecycle` values used for the status overlay.
- Check which KLINV sequence row the invoice code reads.
- HD boxes map to 20GP (decision 10); recheck if any are truly heavy duty.
- Agree the go-live counter reset.
- Run the 009 preview.

Suggested order of work: `docs/build_order.md`.
