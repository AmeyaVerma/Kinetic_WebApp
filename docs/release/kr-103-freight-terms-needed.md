# kr/103 New booking: MBL and HBL freight terms are needed

RKS and Kinetic freight bookings. WEBSITE FIRST, then SQL 4057 (undo: 4057_undo.sql): the form before this one does not ask for the terms, so with the SQL first no booking could be made.

- New booking and Reuse booking ask for the MBL and HBL freight terms. Without both the booking is not made, by the database too.
- The MBL decides: MBL Prepaid is a Prepaid shipment, MBL Collect is a Collect shipment, whatever the HBL says. The form says which.
- Bookings already made are not touched. A consolidation parent needs only the MBL terms.

Checked: run, second run refused, undo, rerun; one day of work of both companies in the database, same result as before; quick suite 114 green; both companies on screen, all four combinations.
Rollback: 4057_undo.sql, then the website back to the previous release.
