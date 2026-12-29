# kr/069: container list and dates

Found in the full test of 28 Dec 2026. RKS and Kinetic both, unless a line names one.

## What changed
- Container rows keep their order after every save. The "Depot, photos" panel stays on the container that was opened, so damage, EIR and photos go to the right one.
- A date that is refused goes back to the saved one, with the reason under the cell.
- Impossible values are not saved: packages below 0, a weight above 60,000 kg, a VGM below 1,500 kg. Unlikely ones get an amber line and are saved: weight above the plate or the usual maximum, VGM below the gross weight or far above it, one seal on two containers, a very heavy average or more than 50 containers on a new booking.
- Kinetic NVOCC: Discharged, Port out, Delivered or Empty back before the shipped on board date is refused when typed. Delivered or Empty back without Discharged gets an amber line, because the fleet follows the dates in order.
- An empty return in the future is a plan: the container is not counted as back before that day.
- Paste from Excel or a mail: number, type, seal, packages and weights are read, and the old and new numbers are shown before anything is saved. Kinetic's paste checks the fleet first.
- A container number replaced or cleared on MNR can be put back with Undo.
- Kinetic: a typed container number is taken, or stays with the reason in red. The list of suggestions is no longer cut off.
- "Add the booked blanks" uses the booked type.
- Undo of a bulk date also clears the date the lifecycle step got from it.
- Lifecycle: a container step pressed while containers have no date says so first, with a link to the dates. It can still be ticked.
- "Enter dates" (Kinetic Home, Today and the booking) opens the Container dates card with the right date chosen.
- Date and time fields are typed DD/MM/YYYY and a 24-hour time.

## What did not change
Who may do what. Which dates RKS may plan ahead. Existing records: nothing is corrected by itself. No field was removed.

## Database changes and order
SQL 4035 (`4035_container_dates.sql`) first, then the website. Three functions: `rks_mnr_boxes` (order), `ff_container_steps_sync` (Undo), `guard_kl_box_date` (before the ship sailed), and the time stamp of new containers (a new list stays in the order it was typed). The website also works for the minutes before the SQL is run.

## Functions to deploy
None.

## Corrected in the second check
- Paste: a heading "Customer" is not taken for the custom seal, and a seal that looks like a container number stays a seal when the list has headings.
- An empty return in the future is also not counted as back in the tracker lists and in the customer's status line.
- The amber line for a blank Discharged date says what the fleet really shows.
- Manifest filing rows on the Kinetic Shipment tab keep their order after a save.
- A weight that was already saved wrongly does not block another change in the same row; only what is typed now is checked.
- "Enter dates" does not open the card again later, and an old VGM message goes away when a new figure is typed.

## Tested
- Type check and website build.
- Rule tests: mnr, home, cutoff, lifecycle, kinetic, morning, nvlist; ui and lists file by file; release/migrations.
- Database, on a local copy: `tests/mnr/container-dates-db.sql` passes. `tests/kinetic/boxes-follow-db.sql` and `tests/kinetic/fleet-follows-db.sql` pass once the test records left in the copy by earlier runs are cleared. SQL 4035 run, refused a second time, undone to the exact old functions, and run again.
- In the browser, RKS and Kinetic, desktop, and phone width for the dates.

## Not tested
- The tracker lists and the customer's status line with a future empty return were not opened on screen (the status line has a rule test).
- `tests/release/sql-syntax.sh` could not run on the test machine.
- `tests/kinetic/whole-way-db.sql` stops at the customer's approval of the BL draft. It stops at the same place without SQL 4035.

## Undo
Website back to the release before. Then `4035_undo.sql`.
