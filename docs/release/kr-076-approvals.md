# kr/076: approval screens

Built from the full test of 28 and 29 Dec 2026. Built, waiting for approval; not live.

## What changed
Invoice approvals (RKS and Kinetic), the Final Checker's Invoicing page, and BL approvals where they share the same card:
- Approve and Reject are on the screen when the page opens. The document takes the height that is left under the title; on a low screen the list of things to check scrolls inside itself.
- After a decision the next document opens in the same place, so its buttons (also Pre-approve) wait one second. A second press meant for the last one does not decide the next one.
- Reject on a proforma asks once, in place: "Reject PF...?", "Yes, reject", "Do not reject". No pop-up. The comment stays optional.
- The line after a rejection says "with your comment" only when one was written; otherwise "You wrote no comment."
- Rejected without a comment: the person who made the proforma sees on it what does not match the booking. It is read with that person's own rights, never copied from the approver's screen.
- Whoever had approved or pre-approved a proforma is told when somebody else rejects it.

Deleted invoices (RKS Settings > Bin and year close; Kinetic Invoicing > Deleted): Restore asks once on the row, with the amount and the reason it was deleted, and says afterwards what was restored.

## What did not change
Who approves, in which order, and what is checked. A BL still needs a comment to be sent back. Approving with things to check still takes one press (a question for the owner). Who may restore.

## Database changes and order
SQL 4042 (4042_rejected_tell_approvers.sql): the notice to earlier approvers, in rks_invoice_approval_decide. Website and SQL do not depend on each other; any order.

## Functions to deploy
None.

## Tested
All on a local copy.
- Buttons measured in view: 1440x900, 1366x768 and 1280x640, RKS and Kinetic, as checker and as Final Checker.
- Reject as checker at RKS and at Kinetic: double click, Escape, then pressing the same spot again and again while the next one opened. Only the first was rejected.
- Reject with a comment, Approve with a double click: one decision each. Phone size: the question shows and fits.
- The maker's view after a rejection without a comment (RKS). Restore with the question (RKS).
- SQL 4042: applied, second run refused, undone (function back to the same text), applied again. tests/approvals/reject-db.sql passes.
- node tests/approvals/run.mjs, node tests/home/run.mjs, type check.

## Not tested
- Phone alerts for the new notice. Restore at Kinetic (same list, not opened there).
- Deciding a BL (the buttons were measured in view with a BL waiting; the BL's own rules are not touched).

## Undo
Website back to the release before; 4042_undo.sql for the notice. Any order.
