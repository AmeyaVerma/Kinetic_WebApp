# MNR: All tab, and every open booking shows (16 Dec)

Siddharth (16 Dec): "need all (import,export bookings both should be there) beside import and export filter" and "why does it just show 11 bookings".

## Why only 11
`rks_mnr_boxes()` (SQL 1221) joined `ff_containers` with an inner join, so a booking with no container rows never came back.
On 16 Dec the live RKS data had 46 open imports and 7 open exports, but only 11 imports and 4 exports had container rows.

## What changed
- **SQL 1241** (`supabase/migrations/1241_mnr_all_bookings.sql`): `rks_mnr_boxes()` uses a LEFT join on containers. A booking with none comes back as one row with `container_id` null,
  plus three new booking columns (`booking_containers`, `booking_size`, `booking_ctype` = number_of_containers, size_of_container, container_type) so the row can say what was booked.
  Same access gate, same open-booking rule, no amount columns, no data changed. Drop + create (the return type changes). Proof: `1241_proof.sql`. Undo: `1241_undo.sql`.
- **All tab** (opens first): Import and Export bookings together, an Import or Export tag on each row. Columns: Booking · route, Customer or shipper · line, Containers,
  Where they are, Free days end · cut-off, Left (free days for imports, POL free days for exports). Expanding a row shows that booking's own container table.
  Chips: All, Over free days, Ending in 3 days, Not out of port, Export cut-off in 2 days, Dates missing, EIR missing, No containers added. Excel on All has a Type column and both sides' columns.
- Tab counts use what the page shows (an export loaded more than a week ago is not counted). `?tab=Import` / `?tab=Export` still open those tabs; no `tab` opens All.
- **No containers added**: shown in Where they are, with ETD/ETA; Containers shows the booking's own count/size ("3 × 20'GP", caption "as booked"). New chip "No containers added" on All, Import and Export.
  Daily list adds a "No containers added" section only when the ship is close: import ETA within 3 days or passed, export ETD within 3 days. Export cut-off in the Daily list counts these too.
- Sort: red, amber, green, grey; then not started; bookings with no containers last.
- Before SQL 1241 is applied the page works as today (11 + 4), with the All tab.
- Test: `npm run test:mnr` (tests/mnr), added to `npm run check`.

## Edit dates and numbers on MNR (16 Dec, second ask)
Siddharth: "it doesnt have an option to edit the container dates, i want it to be edited in mnr and sync in lifecycle".
- Opening a booking row on MNR now shows its containers with editable dates and container numbers (`src/components/rks-booking/MnrContainerEdit.tsx`),
  plus an "Apply to all" row when the booking has more than one container.
- One source, nothing copied: dates save through `set_ff_container_dates` (the call the Container info tab and Lifecycle container steps use),
  so the lifecycle step ticks/unticks and the free-days clock move the same way. MNR Port in = `discharged_on`, Empty return = `empty_dropoff_on`, export Loaded = `sailed_on`.
- Numbers save to `ff_containers.container_no` like the Containers card (format and check digit checked on screen; the server still refuses a number on another ongoing booking
  and needs the Container info tab tick). Clearing a number puts it back to blank.
- Same warnings as the booking (date before an earlier one, blank before a filled later one); they never stop the save. Only staff logins can edit (same rule as the booking).
- No booking history line is written: the Container info tab does not write one for these either. No new SQL.

## Ameya
1. Merge `claude/project-thread-aqj5v9`.
2. Run `1241_mnr_all_bookings.sql`, then `1241_proof.sql` (every row true; the second query should show Import 46 / Export 7 or today's numbers).
PUSHED: claude/project-thread-aqj5v9 5a2d0c7 (on origin/main 5784f06), SQL 1241 for Ameya to run
PUSHED: claude/project-thread-aqj5v9 62f16bc (on origin/main 132ed1f), editable dates and numbers on MNR, no new SQL
