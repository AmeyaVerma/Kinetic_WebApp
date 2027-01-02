# kr/163 Agents

Built by Kin/Rks Dev, from `kr/162`. January 2027 document, change 24. RKS and Kinetic. Admins only.

## What changed
- `/agents` for an Admin is now the figures page; `/agents?a=<agent>` is one agent. The list of agents is at `/agents?list=agents`; staff get it at `/agents` as before. `/agents/:id` is unchanged.

## Database
`4088_agent_figures.sql`: one reading function, `agent_figures()`. Nothing is stored.

## Rules
- Confirmation time: from the "Booking request" date to the "Booking confirmed" date of the Lifecycle. A confirmation dated earlier is not counted and is named on the page. Kinetic NVOCC bookings have no such dates.
- Ongoing rates: the latest buy per agent, POL and line on open bookings, per TEU.
- Rebate credit: rebate x containers of the bookings of the period; a rebate we give, or one from another party, is not in it.

## Order
After `kr/157` to `kr/162` (SQL 4082 to 4087): SQL 4088, then the website.

## Tested (copies only)
Database: staff and the third company refused, company walls, direction of a rebate; run, undo, run again. Browser: RKS and Kinetic, MD view, staff, phone.

## Not tested
Live data.

## Undo
Revert the merge commit, then `4088_undo.sql`.
