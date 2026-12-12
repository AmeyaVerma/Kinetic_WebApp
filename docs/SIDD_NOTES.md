# SIDD notes: M8 (invoicing, customers, agents, masters) and #36 (Admin workbook library)

Branch: claude/project-thread-5vfyyi, started from origin/main 4e8401c (12 Dec 2026).
Item numbers are Siddharth's manual-test numbers. SQL files are written only, never run: M8 range 0890-0899, #36 range 0795-0799.
Each SQL file has a matching <number>_proof.sql (BEGIN; checks; ROLLBACK;). Screens keep working before the SQL is applied.

## Tests
- tests/home/run.mjs fails on origin/main 4e8401c too (an Import/Export KPI case, E1 vs E1,I1), so it is not from this work. tests/booking/readback.mjs needs live credentials and was not run.

## Questions and the choice made (carry on without waiting)

- #93 Unbilled: "past a chosen lifecycle step" is chosen on the card itself (one step for imports, one for exports), kept in this browser (localStorage). No step chosen = every live booking with no Tax Invoice. A Proforma does not count as billed.
- #97 Deleted invoices: the one place is Invoicing > Deleted (count on the tab). The filter-bar button is gone and the Bin no longer lists RKS invoices (it points to Invoicing > Deleted). Kinetic's Bin is unchanged.
- #98 Delete reason: pick-list (Raised in error, Duplicate, Wrong customer, Wrong booking, Wrong charges, Customer cancelled, Other) plus a note; Other needs the note. Server (0890) refuses a reason under 5 characters. The Deleted tab is a table with Booking and Deleted by (0890 list_deleted_invoices_detail; falls back to the old list, showing —, until applied). 0890 patches delete_invoice in place so the 0281 access gate stays.
- #105 Named user on each rate: older rows say only "staff", and nobody can tell who that was, so they read "Name not recorded" rather than being guessed. New entries are stamped with the profile name by SQL 0891. Until 0891 runs, the proof uploader's name shows where there is one.
- #106 Weekends: no inputs and no Save on Saturday or Sunday (the server never needed a weekend rate). The carried-over rate is named instead.
- #107 Credit days: taken from the party's credit days (Credit limit box) first, then the customer's payment term looked up in the Payment terms master, then "Net N" in the term's text. Due date = invoice date + days. The screen shows the due date to everyone who can open the invoice, and the number of days only to an Admin. SQL 0892 does the same on the server so no path saves a same-day due date. Question: should a Tax Invoice raised later take its own date + days? Choice: yes, the due date follows the invoice date until the invoice is locked.
- #120 Bill-to: a new invoice on a booking already starts with the booking party (the booking's customer); where the booking has no booking party, the customer id is used. If someone picks another party, a warning names both and offers one tap to switch back. Question: block billing someone else? Choice: no, warn only, because an agent or notify party is sometimes billed on purpose.
- #110 SOA Customers tab: lists every customer with a live booking (booking party), with a Bookings column, plus anyone with an unpaid Tax Invoice. Owing customers come first, largest first, then the rest by name.
- #119 Bookings & statement (RKS): one read, rks_customer_account (SQL 0893), gives the same booking rows as the Overview plus the statement. Admin sees every sales document (Proformas listed but not counted in the totals); Accounts with amounts ticked see issued ones; others see bookings only. Totals are per currency (INR and USD kept apart). Before 0893 runs, the tab uses the Overview's function for bookings and reads invoices directly.
- #122 Customer Overview counts: "This year" now counts bookings made this financial year (booking date), open or closed, so it can be compared with Open; before, it counted only bookings whose ETD fell in the year, and a booking without an ETD was left out. The profit trend shows the same financial year as the Profit tile and adds up to it, oldest month first. Bookings are listed newest number first.
- #123 Customer General tab (RKS): GSTIN, State, Country, IEC, PAN, email and phone from the Parties master; the address is shown once (city/state/PIN only added when the street line lacks them); "Edit customer details" opens the party in the Parties master (one place to edit, no second form). Shown to Admin and to anyone ticked for Parties or customer profile.
