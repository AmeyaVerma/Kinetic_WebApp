# kr/041: Kinetic menu, MNR and Documents

Asked on 28 Dec 2026: Fleet and Free days inside an MNR dropdown only; Delivery orders and BL approvals in the Documents dropdown. Kinetic.

## What changed
- First version (MNR and Documents menus) was held by Siddharth on 28 Dec; it was on the live site for about two minutes and taken back. This is the second version, from his messages the same day.
- NVOCC is a menu: NVOCC bookings, Documents, BL approvals, Local charges, Enquiries (Admin only, as before).
- MNR is a menu: Repairs, Tracking, Seals, Free days, Fleet. The page "Free days & M&R" has no row of tabs any more; each line of the menu opens its part. The old addresses still open the right part.
- "Freight MNR" is no line of its own: Tracking has the same list under "Freight jobs".
- Freight forwarding and Delivery orders are plain links. Finance no longer holds Local charges.
- Everyone sees only what their rights open, as before.

## What did not change
The pages, their addresses, and who may open them. RKS and Fedrex menus.

## Order
Website only. No SQL.

## Tested
- Menu tests (`tests/kinetic/shell.test.mjs`), type check, build.
- Opened on a local copy as an Admin, the documents person, the containers person and the accounts person: each sees only their own pages, the right menu is lit, no errors.

## Undo
Put the website back to the release before.
