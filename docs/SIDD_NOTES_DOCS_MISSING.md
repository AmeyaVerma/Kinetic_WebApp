# Change 10 of 11 (19 Dec 2026): "Docs missing" before the tax invoice — notes

His approved words (main chat decisions log, 19 Dec 6:58 AM IST, "Go with this"):
"Docs missing" column on proforma list + proforma page; export: booking copy, SI, VGM, SB, approved HBL draft, MBL; import: MBL, HBL,
IGM no, arrival notice; plus KYC gaps and TDS letter when cut. Proforma always allowed; tax invoice button grey with "Missing: ..." until
clear. Required list per booking type editable per company in Settings.

## SQL 1530 (LIVE 19 Dec, applied with apply_migration 1530_docs_missing_before_tax_invoice)
Files: supabase/migrations/1530_docs_missing_before_tax_invoice.sql, 1530_proof.sql (16 of 16 ok in a rolled-back run on live), 1530_undo.sql
(undo tested in a rolled-back run: create_tax_invoice comes back byte for byte, same md5).
- Table docs_required (tenant_id, booking_type Export/Import, items text[]). No row = the approved default list. Audit trigger on.
- docs_required_choices(): the keys Settings can tick. Keys are ff_doc_files slots plus HBL_DRAFT_APPROVED and IGM_NO.
- _ff_docs_missing(ff, party) internal: jsonb {docs, kyc, kyc_note, tds, missing, booking_type}.
  - HBL_DRAFT_APPROVED counts when an HBL draft file is approved on the Documents tab, or dsr_bl_confirm / dsr_blfinal_confirmed is set,
    or the final HBL is in. Text "HBL draft approval" when a draft is in but not approved, else "Approved HBL draft".
  - VGM counts when a VGM file is in, ff_shipments.vgm_done, or every container has vgm_kg. MBL also counts ff_shipments.mbl_uploaded.
  - IGM_NO = ff_shipments.igm_no not blank.
  - KYC: party_kyc_gate_row (changes 1 and 5). Blocks (joins "missing") only when that gate says blocked, i.e. the Admin's KYC block switch
    is on and there is no 30-day override. Otherwise a Partial/None status is returned as kyc_note (shown grey, not blocking). Reason: one
    switch decides KYC everywhere; on 19 Dec kyc_block_on is false for all three companies, so KYC shows but does not lock yet.
  - 1531 (live, proof 6/6): KYC also follows change 5's running-booking rule (ff_kyc_running): a booking made before the KYC block
    was switched on, or under an Admin override, keeps KYC as a grey note. RKS switched the KYC block on 19 Dec 7:40 AM IST, so every
    booking made before that is a running one; KYC holds tax invoices only on bookings made after it.
  - TDS: _tds_letter_pending (change 2).
- ff_docs_missing(ff, party): staff of that company only. invoice_docs_missing_many(ids): open sales proformas on ff bookings.
- docs_required_get() (staff) / docs_required_set(type, items) (Admin only; refuses items not offered for that type; keeps screen order).
- create_tax_invoice patched just before the 1520 TDS block: a sales proforma on an ff booking is refused with
  "Missing: a, b, KYC ..., TDS letter. The proforma stays as it is; the Tax Invoice can be created once these are in." One message for
  papers, KYC and TDS, so the KYC trigger (1510 guard_kyc_invoice) and the TDS check never speak separately here.
- Kinetic NVOCC invoices (booking_id, no ff_shipment_id) are not touched by 1530; the kinetic-erp channel builds its own and can reuse
  docs_required (tenant-scoped).

## SQL 1532 (live, proof 6/6, undo restores both functions byte for byte): one list with the RKS Paid-first rule
The same morning another session built 1610/1611 (Ameya: on RKS a draft becomes a Tax Invoice only once paid, with UTR, payment advice
and the TDS declaration, unless an Admin allows it). Its rks_tax_invoice_check already reads _ff_docs_missing for the papers.
- On RKS the TDS letter is left to 1611 ("TDS declaration pending"): dropped from the 1530 refusal and from rks_tax_invoice_check's docs,
  so it is not counted twice and an Admin's allow (tax_override_at) is not undone by 1530. Columns still show "TDS letter" (spec).
- The 1530 refusal on RKS names the papers/KYC and then what 1611 waits for, in one message, e.g.
  "Missing: MBL, HBL, IGM no., Arrival notice, Payment pending, Payment advice pending, UTR pending. ..."
  The Admin allow lifts the payment items only; the papers still hold (spec has no override for papers).

## Screens
- Editor on RKS: the Paid-first amber strip ("Pending for the Tax Invoice: ...") is the one list (it reads the same check). It now says the
  papers go on the booking, with Open Documents, and the Admin's Allow 30 days when KYC holds it. DocsMissingNote shows where that strip does not.
- Merged with change 5 (KYC block, 3aa73a6): the Create Tax Invoice button is grey for either rule; its hover text is the one "Missing: ..."
  list when anything is missing, else change 5's KYC reason. The red KYC line shows when KYC holds the proforma itself (change 5) or where
  the Docs missing note does not apply; otherwise KYC sits in the Docs missing list, with the Admin's "Allow 30 days" beside it.
- src/lib/docsMissing.ts: the one client reader (useDocsMissing, docsMissingFor, docsMissingChanged, missingText). ffDocs.uploadFiles,
  TdsLetterStrip upload and partyKyc.kycChanged call docsMissingChanged() so an open proforma reads again.
- src/components/invoicing/DocsMissing.tsx: DocsMissingNote (proforma page) and DocsMissingCell (lists).
- Invoice editor: on a sales proforma on an RKS booking, the note under the KYC line ("Tax Invoice locked. Missing: ..." + Open Documents,
  or "All documents in"); Create Tax Invoice grey with "Missing: ..." on hover while anything is missing.
- Finance > Invoicing (AccountsPage, RKS): "Docs missing" column (in the Columns picker; always shown on the Proforma filter, because a
  column set saved before this has no such column). Open proformas show "All in" or "N missing" + the list.
- Booking Invoicing tab (InvoicingPanel, RKS): "Docs missing" column on proforma rows.
- Settings > Documents (Admin, RKS): "Papers needed before a Tax Invoice" with Export and Import tick lists and Save.

## Live state at build (19 Dec)
- Only 2 open RKS proformas (PF2627-0006 on RKSF2627000008, PF2627-0004 on RKSF2627000001), both imports. PF2627-0006 reads
  Missing: MBL, HBL, IGM no., Arrival notice. Very few papers are uploaded on RKS bookings, so most new proformas will start locked.
