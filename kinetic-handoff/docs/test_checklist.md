# Kinetic NVOCC: test checklist

Every edge case and sync risk from the process flow doc, with the screen it shows on and how it is covered.
"SQL test" means it is already checked by `sql/test/99_smoke_tests.sql` (70 of 70 pass on a local copy).
"Build" means the rule is in the spec but the code still has to be written.

## Money stays hidden (run these first, as an Ops user and as Accounts)

| Check | Screen | Covered by |
|---|---|---|
| Ops sees no sell, buy, rebate, profit or commission on any list, detail, export, PDF or API response | K02, K04, K07, K19 | SQL test (booking charges, D&D rates, agreements return 0 rows) + Build: API strips fields (`stripMoney` in code/) |
| Ops with the SOA tick still sees no agency agreement | K16, K17 | SQL test |
| Accounts sees invoice, D&D and M&R amounts, never profit | K07, K12, K13 | SQL test (D&D amount) + Build for invoices |
| M&R staff see repair lines but no amounts | K12 | SQL test |
| Approval cards for staff carry no amounts | K21 | SQL test (M&R payload) + Build for other types |
| Customer sees free days and the first rate, never Kinetic's tariff table or other customers | P01, P02 | SQL test |
| Agent sees only boxes at their port and only published statement months | P03, P04 | SQL test |
| CSV and PDF exports run through the same API, not straight from tables | all lists | Build |
| `containers.per_diem` (lease cost) moved off the containers table | K09 | Build (008 has the copy, drop is commented) |
| `ff_shipments.sell_amount`, `quoted_sell` hidden from staff on KLF | K19 | Build (leak note b in 008) |
| `mnr_jobs.data` jsonb holds no amounts readable by staff | K12 | Build (leak note c in 008) |

## Edge cases

| # | Case | Screen | Expected | Covered by |
|---|---|---|---|---|
| 1 | Rollover at POL or T/S | K04 | Roll record with old and new ETD/ETA and a reason; dates move everywhere; free days unchanged; portal shows it | Build |
| 2 | Short-shipment | K04, K05 | Shut-out boxes move to a new KLNVO booking; HBL covers loaded boxes; detention keeps running on shut-out boxes | Build |
| 3 | Split booking | K04 | New KLNVO number; boxes, VGM and SI lines move with history; invoices stay where raised | Build |
| 4 | Merge bookings | K04 | Only before BL issue and before any tax invoice; merged-away booking Cancelled with link | Build |
| 5 | Cancel before pick-up | K04, K05 | Reason required; reservation released; CRO void | Build |
| 6 | Cancel after pick-up | K04 | Blocked until every box is Empty returned; detention and cancellation charge invoiced first | Build |
| 7 | Cancel with invoices or approved bills | K04, K07 | Blocked until a KLCN clears the invoice (RKS rule, reuse) | Build (reuse RKS) |
| 8 | Amendment after HBL issue | K06, K14, K21 | Admin approval; originals surrendered first; new BL version; charge change by KLCN/KLDN only | Build |
| 9 | Container swap | K05, K09 | Old box: cancel pick-up, back to survey; new box picked; VGM, seal, CRO, HBL draft follow; blocked after HBL issue | SQL test (cancel latest move frees the box) + Build (carry VGM/seal) |
| 10 | Wrong container number typed | K05, K08 | ISO check digit refuses it; number not in fleet refused for KLNVO | SQL test (spaces ignored, check digit) |
| 11 | Same box on two bookings | K05 | Refused by unique open-box index | SQL test |
| 12 | Damaged box on empty return | K10, K12 | Survey damaged, M&R estimate; customer billed only for User lines; dispute through portal | SQL test (estimate flow) + Build (billing User lines) |
| 13 | Lost or total-loss box | K09 | Admin only; box leaves the fleet; replacement value billed | SQL test (Admin-only rule) + Build (billing) |
| 14 | Freight collect not paid at POD | K15, P04 | Agent holds release; detention runs; Admin can hold; SOA shows freight owed | Build |
| 15 | Cargo abandoned | K04, K13 | Booking on Hold with reason; detention accrues; disposal Admin only | SQL test (hold is Admin only) + Build |
| 16 | Hazardous booked without approval | K03, K21 | CRO and BL blocked until Admin approves | Build |
| 17 | Off-hire box picked by mistake | K05 | Refused at pick-up; off-hire is final | SQL test (staff), code test (TS mirror) |
| 18 | Zoho push fails or pressed twice | K07 | One push per KLINV number; reason shown; button greys out after success | Build (reuse RKS push) |
| 19 | Invoice changed inside Zoho | K07, K21 | ERP reads back and flags to Admin; never overwrites Zoho | Build |
| 20 | Agent reports a wrong event | P03, K21 | Ops rejects with a note; box does not move | SQL test (request does not move the box until accepted) |
| 21 | No agency agreement for port and date | K17 | SOA line with no rate, flagged red, never billed at zero | Build (`flagged_no_rate` column is in 006) |
| 22 | BL approved before gate-in | K04 | Status shows furthest milestone; tracker shows each milestone | SQL test (status derived) + Build (tracker) |
| 23 | New financial year | all numbers | Every series restarts at 000001 on 1 April with the new year code | SQL test (numbering) + code test (FY code 31 Mar / 1 Apr) |

Also tested in SQL, not in the doc's list: back-dated move refused, only the latest move can be cancelled, a held box cannot be held twice, CRO quantity limit, detention never billed twice.

## Sync and double-entry risks

| # | Risk | Prevention | Covered by |
|---|---|---|---|
| 1 | Box status differs between fleet and booking | Status only from `container_events`; booking reads the box | SQL test |
| 2 | HBL differs from booking after issue | Issued HBL is a snapshot; edits make a new version | Build |
| 3 | HBL and carrier MBL disagree | Compare boxes, seals, packages, weights before HBL issue | Build |
| 4 | BL number differs from booking number | HBL number = KLNVO number (trigger in 001) | SQL test |
| 5 | DSR or Excel tracker out of date | DSR is a live view; trackers retired | Build |
| 6 | Invoice twice in Zoho | Push keyed by KLINV number | Build (reuse RKS) |
| 7 | GST details drift | Read from Zoho only | Build (reuse RKS) |
| 8 | Portal input overwrites staff work | Portal only creates requests | SQL test |
| 9 | Detention billed twice | Billed-through date + exclusion constraint | SQL test |
| 10 | Agent SOA differs from bookings | Lines posted by events with a unique event key | SQL test (commission posts once) |
| 11 | KLF drifts from RKS | One code path, company settings only | Build (see spec: KLF section) |
| 12 | Two users editing one booking | Editing lock with the user's name (as invoices) | Build (reuse) |
| 13 | Overseas time zones | Dates stored as the port's local date; clocks count calendar days at that port | Build |
