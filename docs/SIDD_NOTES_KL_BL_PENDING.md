# BL pending, Kinetic NVOCC side (change 11, 19 Dec 2026)

Owner's decision (19 Dec): "BL pending list under Bookings + count card on Admin home. Export: HBL/MBL issued not surrendered/telexed/seaway released, customer to chase. Import: consignee OBL not handed in or line MBL not released. Columns: booking, customer, BL no, type (OBL/telex/seaway), status, ETA POD, days pending. Red: export 3 days before ETA POD if not surrendered; import on arrival if OBL not in. Staff mark Surrendered/Released/OBL received + upload surrender copy/OBL scan; row drops, date saved on lifecycle."

This branch builds the NVOCC part (the `bookings` table). The freight side (ff_shipments) is a separate build and is not touched here.

## What was built

- **Bookings > NVOCC bookings > BL pending** (a fourth tab next to All, Arriving this week and DSR view, with its count). Home links open it with `/nvocc?show=bl`.
  - One row per booking and BL kind: export HBL, export MBL, import OBL (the HBL the consignee hands in), import line MBL.
  - Columns: Booking (red dot when red, Export or Import), Customer, BL no. (HBL, MBL, HBL (OBL) or Line MBL, then the numbers), Type (OBL, Telex, Seaway or Not set), Status, ETA POD, Days pending, and the mark button.
  - Search (booking, customer, BL no.), Import or Export, Red only. Red rows come first, then the soonest ETA POD, then the longest pending. Pressing a row opens the booking.
  - Mark: export rows offer Surrendered, Telex released and Seaway released (the one that fits the BL type is picked first); import rows offer OBL received or Line MBL released. Date (today by default, no future date), and an optional file: surrender copy, OBL scan or line release copy. The row drops at once.
- **Admin Home**: a "BL pending" card in the first row (count of rows; red when any row is red, with the red count and the export and import split in the note). It opens the tab.
- **Lifecycle**: four new Document steps, so the date shows on the booking:
  - Export: "HBL surrendered, telexed or seaway released" (`lc_hbl_surrendered`), "MBL surrendered, telexed or seaway released with the line" (`lc_mbl_surrendered`), after Pre-alert.
  - Import: "OBL received from the consignee" (`lc_obl_received`), "Line MBL released" (`lc_mbl_line_released`), before DO released.
  - They can also be ticked on the Lifecycle itself; either way the row leaves the list.

## The rules as built

Never listed: cancelled, voided, closed (status Closed or the Close step ticked) and test bookings, and a booking whose boxes all have a Delivered or Empty returned date.

Export
- HBL row: a live (not cancelled) House BL with status Issued or Released, and `lc_hbl_surrendered` not ticked. Bookings with no BL record (loaded from the old software) count when they have an HBL number and either the "HBL released" tick or an HBL date.
- MBL row: the "MBL received from the carrier" tick, or a Master BL Issued or Released, or an MBL number with an MBL date; and `lc_mbl_surrendered` not ticked.
- Red: from 3 days before ETA POD (and after it). Shown as "Arrives in 3 days", "Arrives today" or "Past ETA POD".

Import
- Nothing is listed once a DO is issued (the DO desk already needed the OBL and the line's DO).
- OBL row: an HBL issued (House BL Issued or Released, or the "HBL approved and issued" tick, or an HBL number on an old booking), the HBL is not seaway, surrendered or express release and not Released (the DO desk's own rule), the DO desk's "HBL surrendered" is not ticked, and `lc_obl_received` is not ticked.
- Line MBL row: the vessel has sailed (box Sailed date, onboard date or ETD passed) or the MBL is known, the DO desk's "line's DO received" is not ticked, and `lc_mbl_line_released` is not ticked.
- Red: the OBL row once the vessel has arrived (a box Vessel arrived or Discharged date, the arrival date, or ETA POD reached).

ETA POD is the last vessel leg's ETA at destination when set, otherwise the booking's ETA.

Days pending counts from: export HBL the BL's issue date (else the "HBL released" tick, the HBL date, the sailing date); export MBL the "MBL received" tick (else the Master BL issue date, MBL date, sailing date); import OBL the HBL issue date (else the "HBL issued" tick, HBL date, sailing date); line MBL the sailing date (else ETD once passed, MBL date). No date gives "—".

## What a mark saves

1. The file, if one is chosen, first: the `booking-documents` bucket and a `booking_documents` row (types "BL surrender copy", "OBL scan", "Line MBL release copy"), so it shows in the booking's Document centre. If the upload fails nothing is saved.
2. The date on the Lifecycle step (`booking_milestones`, the lc_ key above), the same save the Lifecycle tab uses.
3. Best effort: an import "OBL received" also ticks the DO desk's "HBL surrendered" for people the DO desk lets tick it (Admin or the DO desk tick), so the two screens agree. A short note goes on the booking's Comments, e.g. `BL pending: HBL KLMTD2627000010 marked "Telex released" on 19/12/2026. BL surrender copy attached.`, because the Lifecycle keeps only the date. If either fails the mark still stands and the message says so.

No database change. No money is read or shown anywhere on this list or card.

## Readings made where the decision is silent

1. One row per booking and BL kind, not per BL document: the Lifecycle keeps one date per booking, so two HBLs on one booking share one row (numbers listed together) and are marked together.
2. "MBL" on export is the line's MBL to Kinetic; it is listed beside the HBL and marked the same way.
3. Telex covers BL type Surrender and express release (RFS); "Not set" when the BL was never given a print type.
4. A seaway or telex HBL on an import needs no OBL from the consignee (the DO desk already reads it that way), so it gives no OBL row.
5. The DO desk's own ticks ("HBL surrendered", "line's DO received") and an issued DO count as done.
6. A booking whose boxes are all delivered or back empty is not listed: the cargo was let go, so nothing is left to chase (keeps finished bookings loaded from the old software off the list).
7. Red for the import line MBL row is not set: the decision names only the OBL. One line to change in klBlPendingRules.ts if it should go red on arrival too.
8. The four new Lifecycle steps do not hold up Close (a seaway BL may never need them). One word to change (`optional`) if Close should wait for them.
9. The Home card counts rows (BLs), not bookings.

## Files

- src/pages/kinetic/klBlPendingRules.ts (new): the rules, pure.
- src/pages/kinetic/klBlPending.ts (new): the reads and the mark save.
- src/components/kinetic/KlBlPending.tsx (new): the list, the mark dialog, the hook the tab and the Home card share.
- src/pages/NvoccPage.tsx: the BL pending tab.
- src/pages/kinetic/klNvList.ts: `?show=bl` opens the tab.
- src/components/home/KlHomePage.tsx: the Admin Home card (Kinetic only).
- src/components/kinetic/klLifecycleSteps.ts, KlLifecycle.tsx: the four steps; optional steps do not block Close.
- tests/kinetic/blpending.test.mjs (new, run by tests/kinetic/run.mjs): 11 checks.
