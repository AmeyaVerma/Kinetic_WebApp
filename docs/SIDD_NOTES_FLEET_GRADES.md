# Fleet: box grades, build years and the 18 Dec inventory (Kinetic)

Asked by Siddharth on 18 Dec 2026: "add this in the fleet section in a creative way. also make it reflect on the map as well",
with the inventory master, the build-year (YOM) sheet and the inventory sheet. Built on branch `claude/kinetic-fleet-grades`.

## What changed on screen
- Fleet page: a "Box condition and age" card under the map. Grade ring (A / B / C), boxes by build year split by grade, age bands
  (under 15, 15 to 20, over 20 years) and a "Needs a look" list (floor repair, empty over 90 days, no build year, number fails the
  check digit). Every number filters the box list; a chip shows the filter and clears it.
- Box list: Grade and Built columns (build month and year, age in years, amber Floor badge). CSV adds Grade, Built, Age, Condition.
- Map: "Colour by State / Grade / Age". Pin rings and the side list follow the choice; the place and vessel panels show the grade
  mix and average age. The state chips still pick which boxes are shown.
- Box page: Grade, Built (with age) and the condition note.
- Box counts only. No party names, detention, storage or damage amounts from the inventory master are used anywhere.
- The card hides itself until boxes have grades, so the screen is unchanged until 1400 is applied.

## Database: 1400 (Kinetic boxes only)
- Adds `containers.grade` (A/B/C), `manufacture_month` (1-12) and `condition_note`.
- Backs up every Kinetic box's position to `_fleet_1400_backup` (RLS on, no API access) so 1410_undo.sql can put it back.
- Adds 3 depots for review: STAR MARINE - BND, LOTUS - SOHAR, AL MARSA - SOHAR.
- Loads the 336 boxes from the sheets: grade, build year and month, floor note, state, port, depot, report location, since date.
  On-water boxes are linked to their booking where the BL is in the system (14 of 20).
- Adds FCIU2306920 and DFSU1100590 (in the sheets, not in the system). The 10 live boxes missing from the sheets become Off hire.
- Tested on a scratch copy: proof matches (346 boxes, A 69, B 237, C 30; available 277, empty out 23, on vessel 20, damaged 14,
  discharged 2, off hire 10). Re-run is safe. Undo restores everything. RKS and Fedrex are untouched.

## Readings used (approved by "Build it")
1. Grade and build year come from the YOM sheet; month from the build date where given.
2. Place comes from the inventory sheet tab, depot from the yard column.
3. CHABAHAR STAR MARINE tab is counted at Star Marine, Bandar Abbas.
4. PLANK remark = "Floor (plank) repair" note; the box keeps its state.
5. On-water boxes link to a booking only when the BL matches one in the system.
6. Live boxes not in any sheet become Off hire.

## Mismatches to look at
- BLs KLJEASAJ000522 (5 boxes) and KLBNDNSA000527 (1 box) are not in the system, so those 6 on-water boxes have no booking.
- 6 boxes on the Chabahar tab are placed at Bandar Abbas (reading 3).
- LHXU2006453 and SEGU1267449 have the floor note but are marked available.
- 4 numbers fail the check digit: XXXU1516961, ECMU1663477, FORU2021165, SCLU7809927.
- 8 graded boxes have no build year.
- 1400 sets `current_booking_id` on 14 boxes: the booking pages thread should know.

PUSHED to main 18 Dec 2026 after Siddharth said "Put it live". Applied live the same night as migration "1400_kl_fleet_grades_built" (repo file renumbered 1410 because 1400 is the Closed-status file). Live proof: 346 boxes, 336 graded (A 69, B 237, C 30), 328 with month, 8 with no year, 16 condition notes, 14 on-vessel boxes linked, 10 off hire, RKS and Fedrex untouched, backup _fleet_1400_backup 344 rows.
