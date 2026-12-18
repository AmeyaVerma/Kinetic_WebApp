# SIDD notes: final decisions, Part C (Container info, Documents, HBL and MBL reader, Invoicing / Rates / Comments / History tabs)

Source: "RKS ERP final decisions" (Siddharth's walkthrough, 14-15 Dec 2026). RKS tenant only unless a line says otherwise.
Branch claude/rks-final-c-36htf3, started from origin/main 230da1f. SQL range 1140-1159, written only, never run.
Where two decisions conflict, the later one wins ("no approvals for any document or invoicing step; only closing a booking needs one").
The sidebar/menu file is Part A's and is not touched. Part B owns the booking top, Overview, Shipment and Lifecycle: the only Part B file
touched is ShipmentView.tsx (two lines, DO valid upto on the Arrival card) and RksBookingPage.tsx (tab list and the Invoicing,
Comments and History tab bodies).

## Container info tab
- New booking takes containers as quantity × type (10 × 20GP, 3 × 40HC), blank rows with those types appear on the booking: done. The New booking Containers step is now rows of [quantity] × [type] with "Add another type"; on the booking, "Add [n] × [type]" adds blank rows of that type (raising the booked count when needed), each row keeps its delete. "Add the N booked blanks" fills up to the booked count.
- Paste a column of numbers into the first Container no. cell: done. Click (or start editing) a Container no. cell and paste: the numbers fill the rows in order from that row; duplicates and numbers that fail the format or check digit are skipped and listed.
- Warn when a container number fails the check digit: done. The row shows "Fails the check digit". The server already refuses such a number (guard 0222), so a typed or pasted one is not saved and the message says which.
- Hide Custom seal and VGM kg on imports: done (columns and inputs).
- Move "DO valid upto" to the Arrival card on the Shipment tab and warn 2 days before the DO runs out: done. Field on the Arrival card (imports), warning line from 2 days before ("runs out in 2 days", "today", "ran out"). Removed from Container info.
- Container dates "Apply to all": done. One row of date boxes above the table fills every container; single containers can then be changed. The old "Mark for all" is replaced by it.
- Totals row (packages, net kg, gross kg) with a warning when they don't match the booking: done.

## Documents tab
- Only "Mandatory 5/6 · All 5/18", no long paragraph: done.
- 6 mandatory on top, the rest in a folded "Other documents" list: done (a document that blocks a lifecycle step also stays on top).
- "Upload" becomes "New version" on uploaded rows; remove an uploaded file: done. "Remove" on the row and on each version; reason optional. SQL 1141 lets RKS uploaders remove an uploaded file (issued documents stay Admin only; other companies unchanged; soft delete).
- Drop several files at once, then pick each file's type: done. Drop zone with a type picker per file (guessed from the file name), then "Upload N files". An HBL or MBL dropped there is read by the BL reader at once.
- No approvals for any document step: done. The SI/HBL compare keeps the compare and loses its Approve box and button; the BL check has no Confirm step.

## HBL and MBL reader
- Reads digital PDFs, scanned PDFs and photos: done. Text layer first; a PDF with no text, or a JPG/PNG, is read by OCR in the browser (tesseract.js, already in package.json). Container numbers misread by OCR (O/0, I/1, S/5, B/8, Z/2) are fixed only when the fixed number passes the check digit.
- Reads every field: done. BL number and date, shipper, consignee, notify party, delivery agent, origin agent, POL, POD, FPOD, vessel, voyage, container and seal numbers (with type, packages and weights per container where printed), packages, gross and net weight, freight terms, number of originals.
- Nothing skipped silently: done. Every field shows its value or "could not read".
- Compared with the booking, and the HBL with the MBL, field by field: done (live, so a later booking change shows at once). The MBL's shipper/consignee are agents, so only the HBL's parties are held against the booking.
- Presets editable by Admin: done. Settings > Documents > "BL check rules" (new Settings tab, RKS Admin only), table bl_check_rules (SQL 1140) seeded with: RKS is delivery agent on import HBLs, RKS is origin agent on export HBLs, consignee / notify / shipper match the booking, container numbers and seals match Container info, HBL and MBL agree; plus "RKS is consignee on import MBLs" switched off. Rules can be renamed, switched off, deleted or added (party must contain text, party matches booking, containers, seals, HBL vs MBL; HBL/MBL/both; import/export/any). Before 1140 is applied the same defaults are used and shown read-only.
- "BL check" card beside Arrival notice on the Documents tab, last check of MBL and HBL: done (beside Arrival notice on imports, on its own on exports). Shows rules not met in red at the top, each BL with "Read again", the HBL against MBL table and the rules list.
- Containers from the BLs: done. When both are read, every container on both that agrees (seal, type, packages, weights where both print them, valid check digit) goes into Container info by itself: into a blank row of the same type, or a new row; a container already listed only gets its empty seal, packages and weights. Anything that differs, or is on one BL only, is reported on the card and nothing is written for it. Nothing typed is ever overwritten.
- Test: tests/booking/bl-reader.test.mjs (node, no database) passes.

## Invoicing, Rates, Comments and History tabs
- Remove "No invoice has been sent to Zoho yet"; each invoice row shows its own Zoho status: done (the last-run line is hidden on the booking; the per-row Zoho status was already there).
- Hide All / Sales / Purchase / Debit Note / Credit Note until the booking has an invoice: done.
- Small line at the top for Admin: invoiced, cost from bills, profit: done. Taxable value in INR (Tax Invoices and Debit Notes less Credit Notes, created only) against vendor bills not rejected; GST left out of both.
- Rates moves into Invoicing: rates on top, invoices, costing at the bottom: done (Admin; the Rates tab is gone and ?tab=rates opens Invoicing). Lane memory stays under the rates.
- Staff never see buy, rebate or paid to line; line invoices still go in as purchase bills: done. Rates and costing were already Admin only; the buy-based vendor lines block under Purchase is now Admin only on RKS; staff still enter purchase bills.
- No approvals for invoicing on these tabs: partly. Screen wording on RKS: credit/debit note shows no Approve button or badge, the discount box says "Save discount reason". The server side (discount, invoice change, purchase invoice approved at once) is Part D's SQL 1161, so it is not repeated here.
- Remove the "Owner" tag in "People on this booking": done (the other reasons stay).
- A file or screenshot can be attached to a comment: done. "Attach file" (up to 5, 10 MB each) or paste a screenshot into the box. Private bucket comment-files, staff only (SQL 1142). Before 1142 the comment box says to post without the file.
- "Comments 2" on the tab only when there are comments: done.
- Remove the separate Activity list on History; History table stays with search and filters: done.
- Not taken: lane memory for any customer on the same route (nothing changed).

## SQL, in apply order
1140_rks_bl_check_rules.sql, 1141_rks_documents_remove_file.sql, 1142_rks_comment_attachments.sql. Each has a rolled-back NNNN_proof.sql. No edge function changed.

## Merge note
RksBookingPage.tsx has a one-line import conflict with Part B (B drops the WorkPanel import, C drops the BookingActivity import on the next line): keep neither line. Part A and Part D merge cleanly with this branch.

PUSHED 2c49379 (claude/rks-final-c-36htf3): Container info, Documents tab, BL reader and BL check card, BL check rules, Invoicing/Comments/History tabs, SQL 1140-1142.
