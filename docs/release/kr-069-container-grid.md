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

## Tested
- Type check and website build.
- Rule tests: mnr (with the new container list cases), ui, home, cutoff, lifecycle, kinetic, morning, nvlist, lists, release/migrations.
- Database, on a local copy: `tests/mnr/container-dates-db.sql`, `tests/kinetic/boxes-follow-db.sql`, `tests/kinetic/fleet-follows-db.sql`. SQL 4035 run, refused a second time, undone, and run again.
- In the browser, before and after, RKS and Kinetic, desktop and phone width: every change listed above, except those below.

## Not tested
- The amber VGM line against the gross weight or the plate, on screen (its rule has a test).
- Saving a cut-off date and time through the browser (the fields were seen, the reading of the clock has a test).
- `tests/release/sql-syntax.sh` could not run on the test machine.
- `tests/kinetic/whole-way-db.sql` stops at the customer's approval of the BL draft. It stops at the same place without SQL 4035.

## Undo
Website back to the release before. Then `4035_undo.sql`.
