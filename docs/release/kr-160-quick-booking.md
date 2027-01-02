# kr/160 Quick booking

Built by Kin/Rks Dev, from `kr/159`. January 2027 document, change 10 and the button of change 33. RKS and Kinetic, freight forwarding and NVOCC. Admins only.

## What changed
- New page `/quick-booking`: booking party, POL, POD, FPOD, ocean freight and incentive in USD per TEU. Import or Export is read from the two ports. Kinetic chooses freight forwarding or NVOCC first.
- Home: black "+ Quick booking" card in the MD view (in place of "Agents to settle", which stays in its own card lower down), a button on the Admin Homes. Quote helper: "Make quick booking" on each line, filled in, with the line.
- Staff who may make bookings get a notification without any rate, a card on Home with what is still missing per booking, and a note on the booking itself.
- The sell is kept with the quick booking and goes into the rates of each container type once the containers are entered (a 40' is two TEUs). A rate an Admin changed is never touched. Kinetic NVOCC has one sell for all containers, so 20' and 40' together are left to an Admin.

## Database
`4085_quick_booking.sql`: table `quick_bookings` (no direct access), functions `quick_booking`, `quick_bookings_open`, `quick_sell` and helpers, one trigger each on `ff_containers`, `ff_shipments`, `bookings`.

## Rules
The MBL and HBL freight terms, commodity and containers are not asked here and stand as "still to fill in"; the normal New booking form still needs them. The KYC block, blacklist, overdue and credit hold rules apply as for every new booking.

## Order
After `kr/157` to `kr/159` (SQL 4082 to 4084): SQL 4085, then the website.

## Tested (copies only)
Database: staff refused, company walls, wrong ports, KYC block, the same press twice, rates per container type, a type corrected, NVOCC per container; run, undo, run again. Browser: RKS and Kinetic, MD view, Admin, staff, phone, dark.

## Not tested
Live data.

## Undo
Revert the merge commit, then `4085_undo.sql` (bookings and rates stay; the kept sells go to `_data_before_4085_undo_quick`).
