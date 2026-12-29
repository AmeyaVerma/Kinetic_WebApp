# kr/067: Kinetic House BL maker, IGM and BL numbers

From the full test of 28 Dec 2026. Website only.

## What changed
- Two House BLs of one booking with the same containers: an amber line in the BL's check list and in the Admin's approval, and a question before the second one is issued. A part load, where the weights together fit the container, is left alone.
- Shipped on board date before the last gate-in, on another day than the Sailed date, or before the ETD of a booking not marked as sailed: an amber line under the box with "Use <Sailed date>", and the same line in the issue question and the approval.
- Make the BL and + BL: when the booking already carries a House BL number of ours and no BL is made for it, that number is offered first. A second BL says which one is there already.
- Mark released, Originals back 3/3 and "It is back or surrendered" ask first. Originals back can be taken back until the BL is sent to the agent; once a DO is out, only by an Admin, as on the DO card.
- House IGM marked as filed also puts the number and date on the bookings, so Home and the lifecycle see it. Digits only, no future date and none older than a year on the manifest card; the number or date can be changed after filing. The Shipment tab (RKS and Kinetic) shows a line under the box and still saves.
- New HBL draft: a search, open bookings without a House BL first, newest on top.
- A reefer prints 40RF, not 4040RF, on the BL.

## What did not change
The BL backside, the date of issue (the shipped on board date), BL numbers and their series, rights, the free days clause, and what an issued BL prints. Nothing stops the second BL or an early date; it is asked.

## Database changes and order
None. After 066. It touches the same page as 068 (BlManifestPage).

## Functions to deploy
None.

## Tested
tests/booking/bl-warn.test.mjs (new, in test:bl), the BL, Kinetic, Home and backside tests, type check and build. On a local copy as an Admin and as documents staff: second BL drafted, approved list, asked and issued; the normal issue with no warning; date before gate-in and Use the Sailed date; own number used and a new number taken; release, originals back and taken back (as documents staff), refused once a DO is out; the "not sailed yet" line; a saved container split clears the warning; IGM filed, changed, Home card gone and lifecycle step ticked; the question on the DO desk; search; the IGM line on RKS, Kinetic freight and Kinetic NVOCC Shipment.

## Not tested
Signing and mail (not available on the local copy). Saving the IGM on Kinetic freight: on the one booking tried, Save did nothing, with this version and with the live one. A booking whose BL went out from the old system.

## Undo
Website back to the release before. Nothing in the database to undo.
