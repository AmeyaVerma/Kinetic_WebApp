# kr/005-reefer-locals

- What: Kinetic only. One closed line on the Invoicing page opens to the 40' reefer export local charges from Nhava Sheva (Siddharth's tariff). The same line is on the Invoicing tab of an export booking from Nhava Sheva with 40' reefers, NVOCC and freight.
- Admins change the standard rates. On one booking, Admins and the people who make invoices can change a rate for that booking only. Every save asks "Are you sure?" with old and new side by side.
- It puts nothing on an invoice by itself. Every save is kept as a new version; nothing is overwritten.
- A booking with no rate of its own follows the standard of today, older bookings too.
- Database: `4002_reefer_locals.sql`, before the website, after 4001.
- Check: `node tests/invoice/reefer.test.mjs`, `tests/invoice/reefer-db.sh <local copy>`.
- Roll back: the website of before, then `4002_undo.sql` (the rates stay in `lc_sheets_kept_4002` and `lc_sheet_bookings_kept_4002`).
- Approved for live by Siddharth after the previews, 27 Dec.
