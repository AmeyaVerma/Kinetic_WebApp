# SI in: only the HBL documents are mandatory (16 Dec)

Siddharth, 16 Dec: "also, in a booking documents tab, if we upload a SI draft, only HBL things will be mandatory, please enforce this".
Branch `claude/project-thread-2plywb`, from origin/main. SQL 1242 (1242_proof, 1242_undo). Nothing was applied to the live database.

## How it was read
- "SI draft" is the SI slot: "SI Draft from customer" on an import, "SI from shipper" on an export. A current (not superseded) file there switches the rule on; removing it switches it off.
- "HBL things" are the HBL draft and the HBL. "Mandatory" is what the Documents tab marks Mandatory, counts in "Mandatory X/Y", flags "Missing", warns on lifecycle steps and lists as needed before close.
- The other mandatory documents (import DO and Freight certificate; export Booking confirmation, SB copy, LEO) are not BL documents, so they stay mandatory. The SI upload itself never asked for any fields, so there was nothing to remove there.

## Before and after
| | Before | With an SI in |
|---|---|---|
| Import | MBL draft, HBL draft, MBL, HBL, DO, Freight certificate | HBL draft, HBL, DO, Freight certificate |
| Export | Booking confirmation, SB copy, LEO, MBL or HBL | Booking confirmation, SB copy, LEO, HBL draft, HBL |

The MBL draft and the MBL stay on the list as optional rows ("Other documents"), with no Missing tag and no warning on "MBL and HBL draft received". A line under the counts says why.

## What changed
- `src/lib/docChecklist.ts`: `checklistFor(f, files)` applies the rule when it gets the booking's files; `missingForStep` skips the MBL draft and MBL then. Without files it returns the plain list.
- Every place that counts or lists mandatory documents passes the files: Documents tab (counts, rows, tab label), Overview "Documents" card, bookings "Documents pending" filter, Close booking dialog, lifecycle step warnings.
- SQL 1242: `ff_missing_mandatory` follows the same rule (it blocks "Close shipment" outside RKS and feeds the classic lifecycle screen; on RKS documents stopped blocking close in 1018).

## Left as it is
- The arrival notice still waits for both MBL and HBL (Ameya's 1018 rule). Say if that should also be HBL only with an SI.
- Kinetic freight bookings share this checklist, so the rule applies there too.

## For Ameya
Merge the branch, apply `supabase/migrations/1242_si_in_hbl_only_mandatory.sql`, run `1242_proof.sql` (every row true). `1242_undo.sql` puts it back.
- PUSHED 122d833 (2026-12-16): one commit on origin/main 132ed1f. Build passes.
