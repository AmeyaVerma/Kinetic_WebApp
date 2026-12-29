# kr/070: CRO, seals, fleet and repairs

From the full test of 28 Dec 2026. Built, waiting for approval.

## What changed
Kinetic NVOCC, export
- No seals, no CRO: a CRO for more containers than the depot has seals for is refused, on the form and in the database. The same for a typed "CRO issued" date. Containers already picked up from this depot are not counted again; containers that left on another depot's CRO do not count here. A depot whose seals were never counted is still free, with an amber line.
- A CRO valid for more than a year is refused ("Check the year"). Amber lines when the CRO releases more than booked, and when it is valid past the sailing date.
- "Issue CRO", "Allocate" and "Attach containers" on Home and on the booking open the form itself, in one press. After issuing, a link leads to the CRO PDF.
- Allocate boxes: boxes at the port of loading come first; the others are marked "Not at (port)", with an amber line when one is picked.
- When the containers sailed on another day than the ETD, an amber line says so, with "Change the ETD" (the words about the profit month show to Admins only). The departure report (TDR) goes by the sailed date.
- One roll-over form and one list on the Shipment tab. Older rolls are shown in it.

Kinetic NVOCC, import
- Pasted container numbers are checked against the fleet at once. An amber line when Fleet has the box empty at another port. The message names who can add a box to the fleet.

Fleet and M&R
- Add boxes: a form for one number or a pasted list, with check digit, double and "already in the fleet" checks.
- A port written in two ways (with and without its code) counts as one port in the box balance, forecast, Home, the morning gaps and empty moves.
- A chip "Port and depot disagree" lists the boxes to be looked at. Each fleet state has its own colour.
- The container position report counts from the Fleet states.
- Gate EIR: gate and condition are no longer chosen beforehand; amber when a box in repair goes out.
- New M&R estimate: hours and gate-in date are checked before the job is opened.

Freight repairs, RKS and Kinetic
- Repair and invoice dates after today, a cost below 0, letters in a cost and a cost above 1 crore are refused, with the reason beside the container; what was typed stays. Amber for a high cost. "Settled" needs who pays. A question before an invoice or photo is removed.

## What did not change
Who may do what. A CRO above the booked count can still be issued (amber only). No existing record is changed: boxes keep the port they have. The month of the profit still goes by the ETD.

## Database changes and order
`4036_cro_seals_fleet_mnr.sql`, before or after the website within a few minutes. Functions and triggers only, no table and no data.

## Functions to deploy
None.

## Tested
- 4036 applied, refused a second time, undone (functions back exactly as before), applied again, on a local copy.
- `tests/kinetic/cro-fleet-db.sql` and `tests/kinetic/seals-db.sql` on a local copy with 4036: passed.
- `tests/kinetic/crofleet.run.mjs` (new), kinetic `run`, `nvdetail`, `crodepot`, mnr `run`, home `run`, and the charges, reports, morning, lifecycle, health and export suites: passed. Type check and build clean.
- In the browser on a local copy as Dhananjay, Chitra and an Admin, before and after. Also saved there: a CRO, an allocation, a roll-over, a gate EIR, an M&R job, a new box, and repairs in RKS and in Kinetic freight.

## Not tested
- `fleet-follows-db`, `boxes-follow-db` and `whole-way-db` stop on the local copy also without 4036 (their test records exist already, or a later rule asks for the customer's approval), so they say nothing here.
- The question before an invoice or photo is removed was not clicked. Live data, phones, real mails.

## Undo
Website back to the release before, then `4036_undo.sql`.
