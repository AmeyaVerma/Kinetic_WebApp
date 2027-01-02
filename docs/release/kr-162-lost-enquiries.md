# kr/162 Lost enquiries

Built by Kin/Rks Dev, from `kr/161`. January 2027 document, change 35. RKS and Kinetic.

## What changed
- `/customers?view=lost` (button "Lost enquiries" on Customers), Admins only. A row opens the enquiry in place, so it works in the MD view too.
- `/enquiries` and its menu item are open to staff who may open a list of bookings. Reports, Rate cards and Delete stay with Admins.
- New reasons Transit time and No reply from us in time. "Rate the customer wanted" is now "Lost to".
- A booking that staff make from a won enquiry is linked back to it. The quoted rate is not carried into the booking's rates when staff make it: an Admin enters the rates.

## Database
`4087_lost_enquiries.sql`: function `enquiries_open()`, three staff policies on `enquiries` beside the Admin one, two more loss reasons. `enquiries_before_write()` now writes who added and who decided from the signed-in person, and refuses a freight booking of another company.

## Rules
- Conversion is won against won plus lost; open ones are named apart.
- The gap is per TEU, for enquiries lost on rate and quoted in USD.
- Comments on an enquiry can be read by staff from now on.

## Order
After `kr/157` to `kr/161` (SQL 4082 to 4086): SQL 4087, then the website.

## Tested (copies only)
Database: staff add and change, cannot delete; staff without the list of bookings see nothing; company walls; reasons; run, undo, run again. Browser: RKS and Kinetic, MD view, Admin, staff, phone.

## Not tested
Live data: no enquiry is recorded yet, so the page is empty on the first day. Confirming a booking from an enquiry as staff was tested up to the filled form.

## Undo
Revert the merge commit, then `4087_undo.sql`. Losses with the two new reasons are kept in `_data_before_4087_undo_reasons` and become "Customer dropped it" with the reason in the note.
