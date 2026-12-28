# kr/041: Kinetic menu, MNR and Documents

Asked on 28 Dec 2026: Fleet and Free days inside an MNR dropdown only; Delivery orders and BL approvals in the Documents dropdown. Kinetic.

## What changed
- MNR is a menu: Fleet, Free days & M&R, Freight MNR (the MNR list of freight bookings).
- Documents is a menu: BL, manifest and DO desk (the page that "Documents" opened before), Delivery orders, BL approvals (it was under Finance).
- Freight forwarding is a plain link, as nothing else was left under Freight.
- A person who may open only one page of a menu sees that page by name on the bar, not a menu of one.

## What did not change
The pages, their addresses, and who may open them. RKS and Fedrex menus.

## Order
Website only. No SQL.

## Tested
- Menu tests (`tests/kinetic/shell.test.mjs`), type check, build.
- Opened on a local copy as an Admin, the documents person, the containers person and the accounts person: each sees only their own pages, the right menu is lit, no errors.

## Undo
Put the website back to the release before.
