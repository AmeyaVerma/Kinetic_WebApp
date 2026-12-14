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
