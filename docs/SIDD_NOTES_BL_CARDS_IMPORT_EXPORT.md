# BL cards: Imports label, export customer BL release (Siddharth, 21 Dec 2026)

His words on the call (relayed): "for imports, it stays the same. Just rename it for imports in like small text ... and for export
shipments ... make a new card for export shipments and add a new lifecycle step called customer has released the BL. And then for those
who haven't released, make a card". His "Go on both" approved the build.

1. **Import card unchanged, small "Imports" label.** The Release BL card shows a small uppercase "Imports" beside its title on the Admin
   Home ("Needs you today" row), on the staff Home tile ("Arrived, release BL pending") and on the Bookings hero card
   ("Release BL not received"). Counts and rules unchanged (rks_release_hold, SQL 2130).
2. **New export lifecycle step** "Customer has released the BL" (`exp_cust_bl_released`, tick, owner Customer), Sea FCL and Sea LCL
   exports, seq 607: right after "BL released" (605), before "Pre-alert sent" (610). Required, not optional. SQL 2432, run on live
   with proof (2432_proof.sql: 3 x ok). Stage: On board (same as BL released).
3. **New export card** "Export BL: awaiting customer release" with a small "Exports" label: open sea exports (not closed, cancelled,
   test or child) where the new step is not ticked, from `rks_export_bl_release()` (SQL 2432). Shows on the Admin Home "Needs you today"
   (when any), as a tile on the staff Home, and opens Bookings > View > "Export BL: awaiting customer release" (`/freight?view=exprelease`),
   with All / Sailed / Not sailed yet filters. Red when any have sailed. No money figures.

Not done: no fourth card on the Bookings hero route (three stops plus the Odex column already fill it); the list sits in the View picker.
At go-live 8 open sea exports were on the list, none sailed yet.
Undo: 2432_undo.sql and revert the commit.
