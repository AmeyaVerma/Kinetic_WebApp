# Track T3: Booking pages (Duet C) — branch `redesign/booking`, migrations 0620–0629 (files only)

Read first: `docs/redesign/00_MASTER_PLAN.md` (shared rules) and `docs/redesign/RKS_REDESIGN_DEV_SPEC.txt`:
- section 3;
- screens 07–12, 15, 16;
- section 7 (import 27 / export 25 steps);
- section 10, rows for Lifecycle, New booking and Master data (Pending entries).

Use the colour names from the start. Merge T1-CP1 from `redesign/shell` when it's pushed and use its components.

## Do in this order

**08 Booking overview (the shell for all tabs)**
- Header: number, import/export, mode, status, at-risk flag, next action, More, Hold.
- Stage strip: Booked, Sailed, On water, Arrived, Delivered.
- Tabs: Overview, Shipment, Container info, Documents, Lifecycle, Invoicing, Rates, Comments, History.
  - Rates is Admin only.
  - Invoicing and Rates *content* belong to T5. You render their tab slot only.
- Cards:
  - next step with owner and due date;
  - parties, route and vessel, MBL, containers;
  - Money (Admin only: sell, buy, rebate, profit, margin; INR at today's rate);
  - invoices;
  - documents with what's missing.
- **No Sales owner anywhere.**

**12 Lifecycle**
- Separate lists: import 27 steps, export 25. Imports never show stuffing or SI steps. T4 adds them to the Lifecycle steps master; until then, filter the current list by booking type.
- Groups: Booking and documents / Arrival and containers / Invoicing and close.
- Each step shows: role tag, date, Done or Pick date. "Mark next step done".
- Close shipment needs Admin; staff see "Admin approves".
- One line of help with an info icon (no long paragraph).
- Keep the ship moving between POL and POD.
- Next action everywhere = the first unticked step of this booking's own list.
- Show "optional" once.

**07 New booking**
- Steps: Basics, Route and vessel, Containers, Rates (Admin only), Review. Staff see 4 steps.
- Fields:
  - type, mode (FCL/LCL/Air, and keep Road);
  - customer*, overseas agent, POL, POD, final destination, line;
  - booking received on, customer reference, notes.
  - **No sales owner.**
- Side panel:
  - Admin: lane memory (last 3 bookings with sell, buy, rebate) and a customer check (outstanding, overdue, KYC; **no credit limit**).
  - Staff: last booking for this customer with "Use these details".
- The draft saves itself every few seconds.
- **POD cannot equal POL** (an inline error, and blocked on save).
- "Add new" on the pickers. A Pending master entry can be used by anyone and shows "Pending".

**09 Shipment details**
- Parties: shipper, consignee, notify, CHA, overseas agent.
- Routing: POL, POD, final destination, line, vessel + voyage, ETD/ETA.
- Cargo: commodity, HS code, packages, gross weight, incoterm, free days at destination.
- A non-Admin changing a key field (party, POL, POD, line) goes to Approvals.

**10 Container info**
- Table: container no, type, packages, line seal, custom seal, net and gross weight.
- Dates per container: discharged, port in, port out, CFS in, CFS out, empty return.
- The first row has **Mark for all**, which copies one date to every container (still editable per container).

**11 Documents**
- Checklist with date and status: 13 items for import, of which 4 are needed before the arrival notice. Upload.
- SI vs HBL draft table (field / SI says / HBL draft says), with mismatches marked. It runs when the HBL draft is uploaded.
- "Ask agent to correct", "Send to customer portal".
- "Send arrival notice" stays locked until the 4 import items (MBL, HBL, invoice, packing list) are in, with a list of what's missing.
- Approve and issue need the tick.

**15 Comments:** a thread with name, role and time. @mention creates a notification. People on this booking: owner, accounts.

**16 History**
- Written by the server, never edited. Search, filter by person and change type.
- Columns: when, who, what, before, after, in plain words.
- Staff see money changes only as "Changed rates · Admin only", with no figures.

## Not yours
- The Invoicing and Rates tab *contents* (T5).
- Lists and Home (T2).
- Shell (T1).
- Access and DB (T4).

## Done when
The build passes, the branch is pushed, and T3_NOTES.md is up to date (DB requests listed).
