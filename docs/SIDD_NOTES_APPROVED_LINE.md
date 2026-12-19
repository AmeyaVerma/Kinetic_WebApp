# Change 8 of 11 (19 Dec 2026): "Approved by system" line on mails with a checked document

His correction (verbatim): "no i just need Approved by system in mails that contain documents which are approved by the system for example
checked and approved to be right by the system like a bl draft is checked against the si draft received etc etc".
Approved: line only on mails with a document that passed a system check, naming what it was checked against (HBL draft vs SI,
MBL vs HBL+booking, arrival notice vs MBL/HBL+IGM, tax invoice vs proforma+receipts, DO letter after payment+TDS).
Failed check = no line, staff see mismatch before send. Plain mails no line.

## What is live (RKS only; Kinetic and Fedrex get no line from this)
- **SQL 1580 (applied on live 19 Dec, proof 13/13 in a rolled-back run):** table doc_system_checks (one row per HBL draft: which SI,
  passed or not, the fields that differed); record_doc_check (Documents tab writes the compare result; staff cannot write the table
  directly); system_check_line(p_table, p_id) answers {line} / {failed} / no line; rks_send_hbl_draft_to_portal now ends the customer
  mail with the line when the check passed. Undo: 1580_undo.sql (puts back the 0652 mail text).
- **HBL draft mail to the customer** (notification_outbox hbl_draft_sent, sent by "Send to customer portal" / "Ask customer to approve"):
  last line "Approved by system: HBL draft checked against the SI." only when the newest SI and this HBL draft were compared and every
  field matched. A newer SI after the check, a mismatch or an unreadable file = no line.
- **Documents tab, SI against HBL draft card:** under the table, either a grey line saying the mail will end with the line, or an amber
  note "No Approved by system line on the mail to the customer: 2 mismatches with the SI (Consignee, Weight)" before anyone presses send.
- **Tax Invoice Send box (RKS invoices):** the message ends with "Approved by system: checked against proforma PF2627-0007 and its
  receipts." when the Tax Invoice was made in the ERP from that proforma and the TDS check (1520) holds nothing back ("and its receipts"
  only when receipts are recorded). When the TDS check holds it, the box says why there is no line. Proformas, booking copies and other
  documents: no line. Email in this box is still off (EMAIL_SENDER_READY); the line rides in the WhatsApp text and will go in the email
  once the sender is switched on.

## Not done, because the check or the mail does not exist yet (no new checks invented)
- MBL vs HBL + booking: the check is live (BL check card) but the ERP sends no mail that carries the MBL or HBL. bl_check outbox mails
  are internal discrepancy alerts (a failed check), so they get no line.
- Arrival notice vs MBL/HBL + IGM: no IGM check exists, and the arrival notice has no mail in the ERP ("Send by email · Later").
- DO letter after payment + TDS: no DO mail in the ERP yet.
- When any of these mails is built, call system_check_line for it and add a branch in SQL for its check.

## Test
- Booking with SI and HBL draft (RKSF2627000030 has both): Documents tab, the card shows Matches or mismatches and the line/no-line note.
  Send to customer portal, then Admin > Notification outbox: the hbl_draft_sent row's body ends with the line when it matched.
- Tax Invoice RKS2627056: Send, the message's last line names PF2627-0007.
- node tests/booking/approved-line.test.mjs
