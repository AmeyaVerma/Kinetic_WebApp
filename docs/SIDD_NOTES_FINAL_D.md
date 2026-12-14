# SIDD notes: final decisions, Part D (DSR and Customer sheet, Invoicing, SOA, Reports, Finance, Approvals/notifications/warnings, Zoho suggestions)

Source: "RKS ERP final decisions" (Siddharth's walkthrough, 14-15 Dec 2026). RKS tenant only unless a line says otherwise.
Branch claude/rks-final-d-284373, started from origin/main 230da1f. SQL range 1160-1179, written only, never run.
Where two decisions conflict, the later one wins. The sidebar/menu file is Part A's and is not touched here.

## DSR and Customer sheet
- Both stay (DSR for us, Customer sheet for customers): done, nothing to change.
- Closed bookings never show in the DSR: done (OpsDsr keepClosed off; this replaces Ameya's 14 Dec "closed stays as CLOSED").
- "ETA Nhava Sheva" becomes "ETA POD": done, both Import and Export read "ETA POD".
- FPOD always shows, even when it equals POD: done (FPOD, else POD).
- Status column (Booked, Sailed, Arrived, Delivered) from the lifecycle, at the end: done (from the booking's stage chip: on the water = Sailed, arrived/at customs = Arrived).
- Remarks column typed on the sheet, carried into Excel and PDF, at the very end: done. New column ff_shipments.customer_sheet_remark (SQL 1160), separate from the DSR's internal remark. Before 1160 runs, remarks are kept in the browser and the page says so. Editing needs the same booking edit tick as the DSR remark.
- Booking No. blank when there is no line booking number: done (line booking number only; the agent's number and the RKS number are no longer used there).

## Invoicing page
- Remove the lone Refresh button, the list updates by itself: done (RKS). Re-reads quietly every minute while the page is open, and when you come back to the tab. Kinetic keeps its button.
- Tiles get one-line sub-text, clicking a tile filters the list: done. Raised this month, Overdue and Waiting for Zoho filter the list by the same rule the tile counts (a chip shows the filter, click it or the tile again to clear). Unbilled bookings have no invoice to filter, so that tile opens its own list of those bookings (each links to the booking's Invoicing tab). The step picker on the Unbilled tile stays, shortened to a "Step" link on the same line.
- Status filter cut to 7 (Draft, Pending approval, Unpaid, Part paid, Overdue, Paid, Cancelled): done. Each invoice falls in one, from its status, due date and the balance left after receipts; Void counts as Cancelled; "Payment awaiting approval" falls in Unpaid or Part paid by balance (no approvals for invoicing). The Status column shows the same word. Pending approval stays in the list as he asked, though no new invoice should reach it now that invoicing has no approvals. Zoho keeps its own column and filter.
- Date filter (This month, Last month, custom range): done, on the invoice date.
- Invoice number opens that invoice with its PDF; booking number opens the booking: done. The number opens the booking's Invoicing tab with that invoice open in its editor (View PDF / Download PDF there); the booking column opens the booking.
- "Bank lines to match" moves to the Receipts and ageing tab: done.
- "Download invoices (CSV)" becomes "Download Excel": done (RKS), same columns, money columns cut for anyone not allowed, as every other Excel download.
- Totals line under the list, filtered totals per currency, Admin only: done (cancelled left out; amount still owed shown beside it where known).
- Not taken: intro paragraph and the Zoho line stay.
