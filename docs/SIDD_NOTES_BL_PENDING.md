# Change 11 (19 Dec 2026): BL pending (RKS)

Siddharth's words: "whoever hasnt surrender/released their bl or submitted, will be shown to us as a list". Approved spec (19 Dec,
"Start the 11 builds"): a BL pending list under Bookings and a count card on the Admin home. Export: HBL/MBL issued, not surrendered,
telexed or seaway released (customer to chase). Import: consignee OBL not handed in or line MBL not released. Columns: booking,
customer, BL no, type (OBL/Telex/Seaway), status, ETA POD, days pending. Red: export 3 days before ETA POD if not surrendered;
import on arrival if OBL not in. Staff mark Surrendered / Released / OBL received + upload surrender copy / OBL scan; the row drops
and the date is saved on the lifecycle.

## Database (SQL 1590, applied on live 19 Dec, proof 17/17; undo 1590_undo.sql)
- No new table. The list is read from the lifecycle.
- Export: step "BL released" (exp_bl_released). Its choice Original / Telex / SWB (ff_step_dates.choice) is the BL type.
- Import: new optional step "OBL received or MBL released (optional)" (imp_obl_received, seq 75, before "DO order raised on the
  line's portal"), RKS only, Sea FCL and Sea LCL, same three choices. Optional, so no step count changed (checked: lc_total and
  lc_done of every RKS booking identical before and after).
- `rks_bl_pending()`: caller's company only, needs a bookings view key (or Admin). A row is listed when the booking is a live sea
  booking (not test, cancelled, closed or a child), its BL counts as issued (export: draft approved or sailed ticked, or an HBL/MBL
  number on the booking; import: BL confirmed, finalised or on board ticked, or a BL number) and its BL step is not ticked. An import
  also drops once DO received or DO release to CHA is ticked. Days pending count from the issue date (else HBL/MBL date, else
  booking date). Red: export from ETA POD minus 3 days; import once arrived (ETA POD reached, discharged / FPOD arrived ticked or
  actual arrival date). ETA POD = pod_eta, else eta (same as the stage engine).
- `rks_bl_pending_set_type(ff, choice)`: saves the type on the step (rb.lifecycle.use).
- `rks_bl_pending_mark(ff, choice, date, note)`: saves the type and ticks the step through `tick_ff_step` (all its rules apply),
  note "BL pending: Surrendered (OBL)" etc. Date required, not in the future.

## Screens
- Bookings > "BL pending" tab (RKS only, count on the tab): `src/components/ops/OpsBlPending.tsx`, data in `src/lib/blPending.ts`.
  All / Export / Import toggle and "Red only". Red rows: red dot, red status line with the reason, red ETA. The type is a dropdown in
  the row. "Mark surrendered / released / OBL received" opens a dialog: type, date (Today button), file. The file (surrender copy or
  OBL scan) is required for an OBL and optional for Telex or Seaway. The file goes on the lifecycle step (STEP_FILE), then the step is
  ticked; the row leaves the list. Unticking the step on the lifecycle brings it back. Link: /freight?view=bl.
- Admin home (RKS): "BL pending" card with the count and how many are red; opens the tab.
- Lifecycle: both BL steps show the type choice (Original / Telex / SWB) in the date editor and a files line
  ("Surrender copy or release" / "OBL scan or release").
- Kinetic: nothing changed (tab and card show for RKS only; the SQL functions work for any company if Kinetic adds its import step).

## Live list on 19 Dec (read as an RKS Admin, read only)
27 rows: 26 imports, 1 export; 9 red (imports past ETA POD, OBL not in). Every type reads "Not set" until staff pick it.
