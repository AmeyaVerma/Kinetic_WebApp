# Kinetic wiring of the RKS finance changes 2, 3, 4 and 6 (19 Dec 2026)

The RKS team built four approved changes on shared code "for both companies". This note says, per change, what Kinetic already
had and what was added so Kinetic's NVOCC side (public.bookings) and the Kinetic menu (KL_NAV) get them. RKS and Fedrex are unchanged.
Branch kl-fin. SQL 1740 is written, NOT applied.

## Change 2: TDS letter (SQL 1520 / 1521, RKS notes SIDD_NOTES_TDS_LETTER.md)
Gap from the RKS notes: "Kinetic NVOCC bookings: SQL reads booking_documents doc_type 'TDS_LETTER', but there is no upload button".

Already covered (checked on the live function text):
- `_tds_job_cut`, `_tds_letter_in`, `_tds_letter_pending`, `tds_letter_status(p_ff, p_booking)` and `invoice_tds_block` all take the
  NVOCC booking (invoices.booking_id, booking_documents TDS_LETTER).
- `create_tax_invoice` refuses the Tax Invoice while the letter is pending for every company except RKS (RKS has its own 1611 paid
  rule). So at Kinetic the 1520 rule stands as approved.
- PDF lock: every invoice PDF is built by `loadInvoiceSnapshot`, which calls `invoice_tds_block` (shared, Kinetic included).
- Portal: `kl_customer_invoices` leaves held Tax Invoices out, `publish_invoice` refuses them (1521).
- RKS paid marking (1611: UTR + payment advice + TDS declaration, the Paid sidebar): RKS only in SQL (`_rks_tenant`) and on screen
  (`payFirst = coKind === 'rks'`). Kinetic NVOCC invoices keep their own paid path (InvoiceRecords, request_mark_paid). Not built for Kinetic.

Added:
- `TdsLetterStrip`: on an NVOCC booking the Upload TDS letter button files the letter in the booking's own folder of
  `booking-documents` (`<booking id>/TDS_LETTER/...`, the folder rule of that bucket's policies) and adds a `booking_documents` row
  of type TDS_LETTER. Who: the NVOCC documents tick plus an NVOCC write tick (Admin has both), the same as the table and bucket
  policies. View letter opens it from booking-documents. RKS keeps its own path and wording.
- `InvoiceEditor`: the strip and the held "WAITING FOR TDS LETTER" card find the NVOCC booking from the invoice row too
  (`row.booking_id`), so they work wherever the editor is opened from.
- `InvoicingTab` (Kinetic NVOCC): people who see invoice status only (no amounts tick) still see "TDS deducted · Waiting for TDS
  letter" and, with the documents tick, can upload it. No amounts, no invoice numbers, and no View letter (the letter states amounts).
- `DocumentCentre` (NVOCC Documents list): the TDS letter row is listed only to people who see amounts.
- SQL 1740 part B: the portal read policy on booking_documents leaves TDS_LETTER rows out, so the POD agent on the booking never
  sees the customer's TDS letter (RKS keeps it as an internal slot that no portal lists; same rule).

## Change 6: Enquiries (SQL 1560, RKS notes SIDD_NOTES_ENQUIRIES.md)
Already covered: the tables, numbering, Admin-only policy and the page are company-scoped (loadEnquiries filters the open company).

Added:
- Kinetic menu: a Sales group with Enquiries, Admin only (KL_NAV), and `/enquiries` guarded Admin only at Kinetic (KL_ADMIN_ONLY_PATHS).
- Party page (`/master/parties/:code`) Enquiries tab at Kinetic (Admin only). Its bookings side counts NVOCC bookings beside freight jobs.
- Reports > Enquiries tab at Kinetic (Admin only), the same report; bookings = freight jobs + NVOCC bookings (`KlEnquiryReports`).
- Enquiry form at Kinetic: "Save and convert to NVOCC booking" (opens `/nvocc?fromEnquiry=<id>`, the New NVOCC booking form filled)
  and "Save and convert to freight booking" (as today). RKS keeps its one button.
- New NVOCC booking form: takes the enquiry, keeps it through Save draft, and on Confirm (Admin) marks the enquiry Won and links the
  booking (`linkEnquiryToNvocc`). Before 1740 is applied it marks Won without the link and says so in the saved message.
- Enquiries list and form show the linked NVOCC booking (from 1740's `nvocc_booking_id`).
- SQL 1740 part A: `enquiries.nvocc_booking_id` (FK to bookings, on delete set null), set only on Won and only to a booking of the
  enquiry's own company (trigger, same function as 1560 plus two lines).

Readings (say if wrong):
1. FPOD: the enquiry's FPOD, else its POD (the NVOCC form needs one; the enquiry form says FPOD is only filled "if not the POD").
2. Agent: the enquiry has one agent. Export = destination (POD) agent, Import = origin agent, no direction = left empty.
3. Box lines of the same type are added together (the NVOCC form takes each type once), at most 999 a line.
4. Nothing else is filled (vessel, dates, free days, commodity, rates stay as the form starts them).
5. In the enquiry figures an NVOCC booking's agent is the POD agent on an export and the origin agent on an import; NVOCC bookings
   have no agent lag (they keep no booking request / confirmed dates). Test, voided and cancelled NVOCC bookings are left out.

## Change 3: No-dues certificates (SQL 1550, RKS notes SIDD_NOTES_NO_DUES.md)
Already covered, nothing added (wiring checked):
- Functions are company-scoped and company-neutral; the year's list reads invoices (NVOCC Tax Invoices and Debit Notes included,
  no ff filter) and vendor_bills (NVOCC purchase invoices included: `submit_nvocc_purchase_invoice` sets vendor_agent_id + vendor_name).
- Finance > No-dues certificates: the Finance section opens at Kinetic (`rksLook`), KL_NAV has Finance; the page is behind fin.no_dues.
  Kinetic has no fin.* Detailed access boxes at all (live access_items: 0 for Kinetic), so at Kinetic Finance, and this page, is Admin only.
- Banner: Layout shows `NoDuesBanner` when `rksLook` (Kinetic included); the database decides who sees it.
- Party page: `PartyNoDuesCard` is on `/master/parties/:code` for every company.
- Bell: Kinetic uses RksTopbar > RksNotifications; `rks_alerts` runs for `ff_rules_tenant` (Kinetic true on live) and has the
  no_dues_chase branch; the Kinetic icon map has it.

## Change 4: Party ledger (SQL 1268 + 1540, RKS notes SIDD_NOTES_PARTIES_LEDGER.md, SIDD_NOTES_LEDGER_GAPS.md)
Already covered: the Kinetic party page (`/master/parties/:code`, PartyDetailPage) shows the Ledger tab (Admin, or the Customer
statement tick) with the same PartyLedger component: Compare (default when linked to Zoho), Zoho books, ERP, the three fixes
(vendor bills matched whoever the vendor is, advances as their own lines, Zoho compare). `party_ledger` reads invoices by party
(NVOCC invoices included, no ff filter) and vendor bills through `vendor_bill_parties` (NVOCC purchase invoices included).

Added (SQL 1740 part C): NVOCC lines had no booking number in the ledger's details column (`party_ledger` named the booking from
ff_shipments only). Two text edits on the live function add the NVOCC booking number when there is no freight job; refused if the
expected lines are not found, so a later RKS edit elsewhere in the function is kept. RKS lines have no booking_id: RKS ledgers are
the same (the proof compares every RKS party's ledger before and after).

Not built (same as RKS, noticed only): agent SOA / settlement payments are not ledger lines.

## SQL 1740 (not applied)
Files: `supabase/migrations/1740_kl_finance_wiring.sql`, `1740_undo.sql`, `1740_proof.sql`.
- Part 1 of the proof applies 1740 inside one script that ends with an exception (nothing can commit): RKS ledgers before = after;
  enquiry link set on Won, cleared off Won, refused for another company's booking; portal policy; `_tds_letter_in` and
  `tds_letter_status` read an NVOCC TDS letter; an NVOCC purchase bill (and sales invoice, if a bare insert is allowed) shows its
  booking number in `party_ledger`. Part 2 is read only, for after applying.
- Proof status on 19 Dec: NOT RUN. The database tool held the script for a confirmation that got no answer, so nothing ran.
- The screens work before 1740: Kinetic enquiries are marked Won without the NVOCC link (the saved message says so), the portal still
  lists TDS letter rows (none exist on live yet), NVOCC ledger lines show no booking number.

## Tests
- `tests/kinetic/enquiry.test.mjs` (12 checks, in `tests/kinetic/run.mjs`): what Convert to NVOCC booking fills.
- `tests/kinetic/shell.test.mjs`: Kinetic rail with Sales > Enquiries (Admin only, guarded); RKS rail list unchanged except the RKS
  team's own Enquiries entry.
