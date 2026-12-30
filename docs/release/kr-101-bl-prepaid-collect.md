# kr/101 Prepaid or Collect on the MBL and HBL against the booking

RKS and Kinetic freight bookings. SQL 4055 first (undo: 4055_undo.sql), then the website.

- The newest MBL and HBL (final before draft) are compared with the freight terms on the booking. A difference shows in red on every tab of the booking, with "Open the MBL" and "Change the booking to ...". A blank booking shows in amber.
- The same line is in the morning summary for Chitra and the Admins ("Prepaid or Collect on the BL").
- Nothing is changed by itself. A BL whose terms could not be read says nothing.

Checked: run, second run refused, undo, rerun; `tests/booking/bl-terms-db.sql` for both companies; quick suite 98 green; both companies on screen, desktop and phone, set and correct saved.
Rollback: website back to the previous release, then 4055_undo.sql.
