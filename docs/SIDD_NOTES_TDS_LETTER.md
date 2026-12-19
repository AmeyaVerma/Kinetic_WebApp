# Change 2 of 11 (19 Dec 2026): TDS check before tax invoice — handover notes

Status (19 Dec ~7:35 AM IST, session 3 on Opus): **SQL 1520 LIVE.** Proof re-run on live inside a rolled-back run: 22 of 22 ok (receipt on a Proforma, auto TDS 200 on 11,600 of 11,800, part payment 300 not TDS, Tax Invoice refused until letter, created Paid after letter, held back again when the letter is removed, Form 16A list/save, bell). Applied with apply_migration 1520_tds_letter_and_form16a. 1520_undo.sql written; its two text-removal regexes checked against the live function text (both remove the 1520 blocks cleanly). UI: in progress (see below).

## Spec (his approved words, main chat decisions log)
Receipt short by ~TDS rate on taxable amount (party's TDS section, +/- Rs10) => "TDS deducted"; then tax invoice can't be made/viewed/downloaded
until customer's TDS letter is uploaded on that job ("Waiting for TDS letter"). Full payment => no block. Form 16A tracked quarterly in Finance,
reminder 15 days after quarter filing date if missing. Other short amounts = normal part payment.

## What exists today (before 1520)
- Receipts: invoice_receipts (amount + tds_amount + tds_cert_ref), record_receipt only on Tax Invoice / Debit Note (not Draft).
- A Proforma is an invoices row (status Draft); create_tax_invoice turns the same row into the Tax Invoice (same id).
- So receipts could never come before a tax invoice. 1520 lets record_receipt take a Proforma (receipts carry over on conversion).
- parties.tds_section exists (1268), shown only for vendors in PartyFinanceCard.

## SQL 1520 (supabase/migrations/1520_tds_letter_and_form16a.sql + 1520_proof.sql)
- ff_doc_files slot TDS_LETTER; invoice_receipts.tds_auto.
- tds_rates_for_section, _tds_match, tds_short_check(p_invoice, p_cash) (screen preview).
- record_receipt rewritten: Proformas allowed (never marked Paid), auto TDS when the rest matches; returns tds, tds_auto, tds_letter_pending.
- _tds_job_cut / _tds_letter_in / _tds_letter_pending (internal), tds_letter_pending(p_ff, p_booking) (yes/no, any staff; for change 10),
  tds_letters_pending() (list, INR only for accounts readers), tds_letter_status(p_ff, p_booking), invoice_tds_block(p_invoice),
  add_tds_letter(p_ff, path, name, size, type) — Finance path <tenant>/receipts/tds-letters/<ff>/..., doc uploaders <tenant>/<ff>/TDS_LETTER/...
- create_tax_invoice patched: refuses while letter pending; settled Proforma becomes Paid Tax Invoice.
- tds_form16a table, tds_quarter_of, form16a_due_on (15 Aug/15 Nov/15 Feb/15 Jun), _tds_by_quarter, tds_form16a_list(p_fy), save_form16a.
- rks_alerts branch kind tds_form16a (Finance + Admin, weekly from due date).
- Proof run 1 (19 Dec, rolled back): failed at add_tds_letter because audit_event('TDS_LETTER_UPLOADED') breaks audit_log_action_check.
  Fixed in the file by removing that audit_event call (ff_doc_files already has an audit trigger). Checks before that point passed far enough
  to reach it (receipt on proforma, auto TDS, refusal of create_tax_invoice). Re-run the proof (paste migration where marked) before applying.
- Proof caveat: it inserts a fake storage.objects row inside the rolled-back run; check that is allowed.
- Still to write: 1520_undo.sql (restore record_receipt from 0204+live text, unpatch create_tax_invoice and rks_alerts, drop new objects,
  restore slot check without TDS_LETTER). SQL numbers: 1520 used; 1521-1529 free for this change (Kinetic channel builds in parallel: recheck).

## UI still to build (nothing written yet)
1. ReceiptsDialog: hint from tds_short_check ("rest X = Y% TDS, will be recorded as TDS deducted"), show "TDS deducted" / auto tag.
2. InvoicingPanel: Receipts button on Proforma rows too; banner "TDS deducted · Waiting for TDS letter" with upload (add_tds_letter), letter shown when in.
3. InvoicePdfButton.build(): call invoice_tds_block first; show the reason instead of a PDF. InvoiceEditor: blocked notice for a held Tax Invoice,
   Create Tax Invoice disabled with the reason.
4. PartyFinanceCard: TDS section select also for customers ("TDS this customer cuts on our invoices"; not set = 194C 1%/2%).
5. Finance > Taxes: Form 16A panel (FY picker, rows party/quarter/TDS/due/status, upload to <tenant>/receipts/form16a/..., save_form16a).
6. RksNotifications: add tds_form16a to MEMBER/MONEY types + icons.
Not covered yet: publish_invoice to the customer portal is not blocked; Kinetic NVOCC (bookings) letter upload has no UI (SQL reads booking_documents doc_type TDS_LETTER).
