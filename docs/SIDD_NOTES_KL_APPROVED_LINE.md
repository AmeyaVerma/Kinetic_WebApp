# Change 8 (19 Dec 2026): "Approved by system" line, Kinetic side

RKS built the line for RKS (SQL 1580, docs/SIDD_NOTES_APPROVED_LINE.md): `system_check_line` answers RKS only. This adds Kinetic.

## SQL 1760 (`1760_kl_approved_line.sql`, undo, proof). NOT applied.
Find-and-replace on the live `system_check_line` text (stops if the text is not the 1580 text):
- Tax Invoice: Kinetic gets the same rule as RKS ("Approved by system: checked against proforma X [and its receipts].").
- New branch `p_table = 'bookings'` (Kinetic NVOCC): the DO letter. Line "Approved by system: DO <no> issued after the payment and TDS checks."
  when the newest DO (kl_delivery_orders, not voided) was not released by an Admin override, `kl_release_problem` finds nothing
  and no TDS letter is waited on. Otherwise no line, with the reason for staff.
- HBL draft branch stays RKS only.
Tested on a scratch Postgres with the live function text (md5 256d92dd...): RKS answers are the same before and after; Kinetic tax
invoice, DO line, unpaid, TDS waiting, Admin override and DO without a number all answer as above; running it twice changes nothing;
the undo brings the function back byte for byte. Live proof (`1760_proof.sql`) not run: the database tool needs his confirmation.

## Screens
- Invoice editor: the Send box asks for the line on Kinetic NVOCC invoices too (`systemCheck={isRks || klNvocc}`).
- Kinetic Send menu (KlSendMenu), DO mail: the line goes at the end of the mail, with a note above Send; a failed check shows why.
- No line on the CRO or arrival notice mails: no system check exists for them (arrival notice vs IGM is not checked anywhere).
- Before 1760 is applied nothing shows (the database answers no line for Kinetic).
