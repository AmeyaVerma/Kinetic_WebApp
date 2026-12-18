# RKS invoice formats in the ERP (thread "RKS proforma and tax invoice formats")

## 17 Dec 2026: tax columns headed separately
- Invoice PDF: CGST + SGST invoices print four headed columns, CGST % / CGST Amount / SGST % / SGST Amount; IGST invoices print IGST % / IGST Amount (were "GST" / "Tax").
- Credit and debit note PDFs: same (they had one "GST %" and "Tax" column for every tax type).
- No SQL.

## 17 Dec 2026: the revised RKS formats are now what the ERP prints
- RKS Proforma, Tax Invoice, Credit Note and Debit Note PDFs (InvoicePdfButton) print on the revised RKS design
  (`src/lib/pdf/templates/RksDocument.tsx`, data from `src/lib/pdf/rksDoc.ts`). Kinetic documents keep their old layouts.
  HBL No. comes from the booking (ff_shipments.hbl_no, no fallback), bank details print only in the remittance box (bank lines
  are taken out of the terms), and when the lines do not fit on page 1 the document runs onto more pages with carried / brought
  forward totals and the summary, bank and terms on the last page.
- New: RKS purchase invoice PDF (a vendor bill), from Purchase invoices on a booking, for Admin and people with the payables
  tick. No Purchase no. and no Entry date on it (his words); the vendor's invoice number is the reference.
- Column heading "Line total" is now "Total" (invoice editor and every invoice PDF); the "INR amount" column is gone from the
  invoice editor (Amount (INR) already shows it).
- TDS (his words: "add an option to add TDS in which we have different slabs, which can be added as A name and %"):
  Purchase invoices → "TDS slabs" (Admin) keeps the slabs; each bill picks one (Admin edit row → Save TDS). TDS = % of the
  taxable value before GST. The bill card, the purchase PDF and the payables balance show TDS and the net payable.
  Needs SQL 1270 (`1270_purchase_tds_slabs.sql`, proof and undo beside it). Until it runs the TDS controls stay hidden and the
  slabs button says it is waiting for the database update; everything else works.

PUSHED 17 Dec 2026: e7c8055 on main (branch claude/project-thread-veogoh). Waits on SQL 1270 for TDS only.
PUSHED 17 Dec 2026: f0762ad on main (tax column headings).

## 17 Dec 2026: full customer address on every invoice and note PDF
- His words: "In invoices, customer address arent coming in full". The invoice saves only address line, city, state and PIN
  (or the raw address when the line is blank), so the rest of a longer address and the country were lost. The PDF now prints
  the longest of the saved address, the party's raw address and its address line, plus city, state, PIN and country where the
  text lacks them (`fullAddress` in invoiceSnapshot.ts). All invoice types, RKS and Kinetic, and the purchase invoice's vendor. No SQL.
- Checked: every RKS format (1 page CGST+SGST, 1 page IGST, long) has headed CGST % / CGST Amount / SGST % / SGST Amount or
  IGST % / IGST Amount columns, in the ERP output and in the samples.

## 17 Dec 2026: CIN in the header, GSTIN / PAN / CIN out of the terms
- His words: "CIN no. should be below the logo and address just like gst pan ... remove gst pan and cin no. from terms and
  conditions and put it up there". The RKS header line now reads GSTIN · PAN · CIN (CIN from Company settings, else read from
  the terms line), and any terms line starting GSTIN/GSTN/GST/PAN/CIN ":" is left off the RKS formats (`rksTerms`).
  Ameya can also delete those three lines from Settings → invoice terms; the PDFs already skip them. No SQL.

PUSHED 45af7cd (full customer address) and cb1e243 (CIN in the header): both READY on Vercel, 17 Dec.
APPLIED SQL 1270 on live (17 Dec, ~06:50 UTC) on Siddharth's word ("you can run sql on live you dont have to ask me everytime"): rolled-back proof first (patches matched once each, Admin adds a slab, staff refused by RLS, no bill changed: live has 0 vendor bills), then applied as migration 1270_purchase_tds_slabs, checked after. TDS slabs button and the TDS pick on purchase invoices now work. Undo: 1270_undo.sql.

## RKS tax invoice numbers (17 Dec)
His words: "tax invoices will be numbered starting from RKS2627056".
- SQL 1273 (APPLIED on live after a rolled-back proof, recorded on live as migration "1272_rks_tax_invoice_numbers": the file was renumbered 1273 because the Kinetic KR6 thread took 1272 at the same time): counter rks_inv (RKS, FY 2627) set at 55; create_tax_invoice gives an RKS proforma the next number when it becomes a Tax Invoice: RKS2627056, RKS2627057 ... (RKS + FY + at least 3 digits). The proforma number stays in proforma_no. Credit/debit notes not renumbered. Existing invoices untouched. Undo: 1273_undo.sql.
- PDF (invoiceSnapshot): an RKS2627... number prints ahead of the Zoho number, also as "Against invoice" on notes.
- Zoho push (zoho-invoice): an RKS2627... invoice goes to Zoho with invoice_number = that number and ignore_auto_number_generation=true, so Zoho shows the same number.
- DEPLOYED 17 Dec: zoho-invoice v18 is live (verify_jwt off), same file as main 169c930.

## Bank details and terms missing for staff (17 Dec)
- Cause: print_identity() gave the bank box and the terms only to Admin or the "print identity" tick. Sudarshan (staff, Invoices view tick, no print identity tick) downloaded RKS2627056 with both blank.
- Fix: SQL 1278 (APPLIED on live after a rolled-back proof: as Sudarshan, before = no bank and 0 terms, after = bank and 7 terms). Anyone with the Invoices view tick now gets the bank details and terms. No rows changed. Undo: 1278_undo.sql.

## Containers line showed "1 ×" (17 Dec)
- Cause: the PDF took the booking's typed count and size first. RKSF2627000057 has count 1 and no size typed, so it printed "1 ×", although its container ESDU2848271 is 20GP.
- Fix (invoiceSnapshot.ts, invContainers): the ERP's one container formatter (containerLabel.ts) now builds the line: container rows' own types grouped ("2 × 40HC, 1 × 20GP"), then the booking's size/type, else just the count. Proforma, tax invoice, credit/debit note and purchase invoice PDFs all use it. Zoho push only sends the count, so no change there. No SQL.
