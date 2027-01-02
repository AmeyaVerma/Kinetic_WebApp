# kr/166-md-booking: the MD's booking page (January change 8)
## What changed
- `BookingGlance` (RKS, Kinetic freight) and `KlBookingGlance` (Kinetic NVOCC): one card under another, shipment facts in four columns, rates card, local charges profit, invoices side by side, cross-check, containers. Kinetic NVOCC gets its rates card here.
- `InvoicesBoth`, `CompareTwo`: tick any two invoices; `?compare=<id>,<id>` on the booking's address. `lib/invoicePair.ts` pairs the charges, before GST, in rupees at each invoice's own rate.
- `useBookingInvoices`: one reading of the invoices for the list, the cross-check and the comparison. Notes are listed, and are no part of the cross-check.
- The quick booking note (kr/160) also shows here.
## Database
None. The figures come from functions of 4083 and before.
## Rules
Admins only, as the page was. Profit is shown once the booking is closed. Two invoices with no charge in common have no margin.
## Order
After kr/165.
## Tested
Unit tests; release suite; browser on the test copy as Capt. Khurana at RKS and Kinetic (freight, NVOCC, quick bookings), staff see no change, phone width.
## Not tested
Dark mode; the PDF and Excel files were not opened; credit notes in a comparison.
## Undo
Revert the merge.
