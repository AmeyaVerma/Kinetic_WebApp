# Search bookings by shipper name (Siddharth, 22 Dec)

His words: "also why cant we search bookings using the shipper name? fix it".

## Cause
The top search compared the text with the booking's numbers and its customer name only. The shipper was never read, so "ekomar" showed the party and
none of its bookings. The two-word search (`rks_smart_search`) did not know the shipper either. The full Bookings list had no Shipper filter.
The simple bookings list (Capt. Khurana) already searched the shipper; its hint did not say so.

## What changed
- `GlobalSearch.tsx`: a booking is found by part of its shipper's name, any letter case. The result says "Shipper NAME" when the shipper, not the
  customer, is what matched. Hint text names shipper.
- SQL 2670 (`rks_smart_search`): two or more words can mix a shipper with a customer, port, month and so on, in any order. Shipper is last in the
  list, so on a tie the old answer stays. A part-typed month of four letters or more ("dece") gives way to a shipper of that name (DECE TEKSTIL);
  "dec" and "december" are still the month. Same company check, runs as the caller, no money read.
- `OpsBookings.tsx`: a Shipper filter beside Customer, with its own search box, remembered and saved with the view like the others.
- `SimpleBookings.tsx`: hint text only, in its own commit.

`ff_shipments.shipper` holds the name as text on every booking that has a shipper, also when it was picked from Parties, so one column is enough.
Kinetic's freight jobs use the same top search and list, so they get both. Kinetic NVOCC bookings (`bookings`) are not changed.

## Checked and not checked
Live names, read only: ekomar 8 bookings, nspc 9, mermer 20, dece tekstil 3; the old search found none of them. SQL tried on a local database with
its undo and proof. Screens tried in a browser at 390 px and 1366 px on test rows. NOT checked: a real login.
Three live bookings have no shipper filled in (RKSF2627000039, 58, 61), so a shipper's name cannot find them.

SQL: `2670_search_by_shipper.sql`, `2670_proof.sql`, undo `2670_undo.sql`. The page and the SQL can go live in either order.
