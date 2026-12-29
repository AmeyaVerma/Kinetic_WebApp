# kr/076: approval screens

Built from the full test of 28 and 29 Dec 2026. Built, waiting for approval; not live.

## What changed
Invoice approvals (RKS and Kinetic), the Final Checker's Invoicing page, and BL approvals where they share the same card:
- Approve and Reject are on the screen when the page opens. The document takes the height that is left under the title; on a low screen the list of things to check scrolls inside itself.
- After a decision the next document opens in the same place, so its buttons (also Pre-approve) wait one second. A second press meant for the last one does not decide the next one.
- Reject on a proforma asks once, in place: "Reject PF...?", "Yes, reject", "Do not reject". No pop-up. The comment stays optional.
- The line after a rejection says "with your comment" only when one was written; otherwise "You wrote no comment."
- Rejected without a comment: the person who made the proforma sees on it what does not match the booking. It is read with that person's own rights, never copied from the approver's screen.
- Whoever had approved or pre-approved a proforma is told when somebody else rejects it, also in the bell of the simple view, which shows only a few kinds of notice.

Deleted invoices (RKS Settings > Bin and year close; Kinetic Invoicing > Deleted): Restore asks once on the row, with the amount and the reason it was deleted, and says afterwards what was restored.

## What did not change
Who approves, in which order, and what is checked. A BL still needs a comment to be sent back. Approving with things to check still takes one press (a question for the owner). Who may restore.

## Database changes and order
SQL 4042 (4042_rejected_tell_approvers.sql): the notice to earlier approvers, in rks_invoice_approval_decide. Website and SQL do not depend on each other; any order.

## Functions to deploy
None.

## Tested
All on a local copy, second check after corrections.
- Buttons in view when the page opens. Checker: 1440x900 and 1366x768 at RKS, 1280x640 at RKS, 1366x768 at Kinetic. Final Checker: 1440x900 in both companies. BL approvals: 1440x900 and 1280x640. Scrolling does not make the page grow.
- Reject as checker at RKS and at Kinetic, two waiting each: double click, Escape, Do not reject, then the same spot pressed again and again while the next one opened. Only the first was rejected. The question fits on a phone, both companies.
- Reject with a comment and Approve with a double click (RKS): one decision each. All three approvals up to final (Kinetic). The Final Checker rejects (RKS) and pre-approves (both).
- The maker's view after a rejection without a comment, both companies. The notice in the Final Checker's bell, both companies.
- Restore: No, then Yes, at RKS as Documents staff and at Kinetic as Admin.
- A BL without a comment is not sent back; with one it is. The BL was put on the list by script.
- SQL 4042: applied, second run refused, undone (function back to the same text), second undo refused, applied again. tests/approvals/reject-db.sql passes.
- node tests/approvals/run.mjs, tests/mnr/run.mjs, tests/home/run.mjs, type check, build.

## Not tested
- Phone alerts for the new notice. Approving a BL (its own rules are not touched).

## Undo
Website back to the release before; 4042_undo.sql for the notice. Any order.
