# kr/047: Terminal taken out, and Reuse booking works again

Asked on 28 Dec 2026, on RKSF2627000063: "remove terminal, theres no need to put in anywhere". The picture also showed "Unknown booking field: terminal."

## Why Reuse stopped
The form of Reuse booking sends every field of a new booking. The database's own list of allowed fields was older: it refused terminal, net weight and POD ETD, one after the other.

## What changed
- No Terminal box on a new booking, a reused booking or the booking page (RKS and Kinetic freight), on Kinetic's Add a voyage window, or in a vessel's voyage list.
- Kinetic NVOCC: "Port / Terminal" on a vessel leg is now only "Port", from the Ports master. A later leg's port still prints as the transhipment place on the BL.
- SQL 4021: Reuse booking accepts net weight and POD ETD (and terminal, from pages opened before this release).

## What did not change
- Terminals already saved stay in the database. On an older freight booking it still fills "CFS / terminal" on the arrival notice, and choosing another POD clears it as before.
- "CFS / terminal" on the arrival notice and "terminal or CFS" on a delivery order: that is where the cargo is collected. Terminal handling charges. Fedrex's own pages.

## Order
SQL 4021 first, then the website.

## Tested
Type check, build; 4021 on local copies, a second run refused, the undo gives the old function back; a booking reused with net weight and POD ETD as an Admin, an unknown field still refused.

## Undo
Website back to the release before, then 4021_undo.sql.
