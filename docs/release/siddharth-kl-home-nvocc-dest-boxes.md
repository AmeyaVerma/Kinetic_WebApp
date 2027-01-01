# Kinetic Home: NVOCC boxes in the "Containers at destination" card

Asked by siddharth, 2 Jan 2027 ("Add NVOCC boxes", from the Home walkthrough of 28 Dec: the card counted freight containers only, so it read zero while NVOCC is Kinetic's main business).

- Kinetic only. The card "Freight containers at destination" on Home is now "Containers at destination": our NVOCC boxes and the freight containers side by side in the same four groups (inside free days, ending in 3 days, over free days, empty returned), one bar for each kind.
- An NVOCC box counts once it has a Discharged (or Port in) date and is not back, on the destination clock, exactly as MNR tracking shows it. Boxes of open NVOCC bookings only. No amounts.
- Each NVOCC figure opens MNR tracking's NVOCC list on its filter; each freight figure opens what it opened before.
- On the Admin Home, the staff Home with card ticks, and My work today. A login that may not read NVOCC containers (the rule of `kl_mnr_boxes`) keeps the freight-only card of before.
- Home asks for the NVOCC containers once for its cards that need them at the same moment (`lib/klBoxesTogether.ts`), so the new count adds no request on the Admin Home.
- RKS and Fedrex: their card and figures are the same as before (the new part is only drawn when the Kinetic Home passes it).

**Live steps:** the website only. No SQL, no edge function.

**Figures on live, read only, 2 Jan 2027:** NVOCC 0 inside, 0 ending, 0 over, 78 empty returned (119 boxes on 38 open bookings; none that is out has a Discharged date). Freight 0, 0, 0, 0.

**Tested:** the count rule (`tests/home/klDestBoxes.test.mjs`, added to `tests/home/run.mjs`) and the same rule against the groups read from live.
**Not tested yet:** type check, lint, build and the full `npm run check` (the project's packages are not installed in the session that built this); the card on screen.

**Roll back:** revert the merge commit.
