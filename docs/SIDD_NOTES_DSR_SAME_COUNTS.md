# DSR and Customer sheet: same counts for every staff member (18 Dec)

Siddharth: "for me its showing 33 shipments and 225 containers, For chitra ma'am it shows, 18 shipments".

Cause: not access. Checked on live as both users: same 56 bookings, 113 containers, same DSR rows (42 imports, 273 containers),
same arrival-sheet rows per customer. The Customer sheet keeps its filters in the browser tab (sessionStorage `rks-customer-sheet-v2`).
A customer picked earlier (NITCO LTD: 18 Turkey shipments) stayed on in her open tab, so the TURKEY band showed 18 instead of 33.

Changes (no permission or money change):
- OpsCustomerSheet: remembered customer/country/line/port/search come back only within 30 minutes (back from a booking keeps them);
  older picks are dropped and the sheet opens on all customers. Type and sort still remembered.
- OpsCustomerSheet: line "Showing X of Y open import shipments because a filter is on (customer ...)" with Show all.
- OpsDsr status report: "Showing X of Y bookings for customer ..." with Show all customers.

Side note: Chitra also has a stale saved filter row (saved_filters rks-bookings __last__, customer NITCO LTD) from the old Freight list.
RKS now runs OpsBookings (t2-bookings), so that row is not read. Left as is.

PUSHED: main, 18 Dec 2026
