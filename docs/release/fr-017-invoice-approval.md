# fr/017-invoice-approval (Fedrex): invoice approval as in RKS, one yes of two

**Status: LIVE, 30 Dec 2026, approved by Siddharth ("yes, take fedrex 013 to 021 live").** Asked for by Siddharth on 29 Dec 2026: the RKS invoice approval in Fedrex, to Capt. Khurana and Sandesh sir, either one can approve. Built on `fr/016-lists-exports`: 013 to 016, then this.

No RKS, Kinetic or shared file is changed. The Fedrex page uses the RKS approval board as it is.

## What changed
- A proforma has "Send for approval", with an optional note. Before, a saved draft waited for anyone with the approvals tick.
- New page Billing, Invoice approvals: Needs you, With others, Done. The proforma's PDF opens with Approve, Reject and a comment. Approve works once the PDF is open.
- It goes to both approvers. The first yes or no counts; a later answer of the other changes nothing and says so.
- Only the approvers decide. Another Admin sees the list without the buttons.
- Rejected: it goes back with the comment, is corrected and sent again. The next round shows what changed, old and new.
- Any change to a sent or approved proforma removes the approval. Payments do not.
- "Take back" while it waits.
- Home and the bell: "Proformas to approve" for approvers; "Proformas that came back" and "not sent for approval" for those who make them.
- Settings, "Who approves proformas": an Admin changes the approvers. "A proforma is approved before it goes to the customer: No" still switches all of it off.
- The PDF buttons stay hidden until approved, as before. Tax invoices need no approval of their own, as in RKS. Purchase bills and notes keep theirs.

## Database: `3916_fedrex_invoice_approval.sql`
Tables `cfs_approvers` (two rows) and `cfs_invoice_approvals`, functions `cfs_proforma_*` and `cfs_approvers_*`, a trigger on `cfs_invoices`. `cfs_decide_proforma` only says "Load the page again". Proof: `supabase/proofs/3916_proof.sql`.

## Going live, in order
013 to 016 first. Then SQL 3916 and the website straight after: between the two nobody can approve. No server function. Proformas approved before stay approved; those not approved show "Not sent" and have to be sent once.

## Tested
- `tests/cfs/cfs-db.sh`: forward, back, forward, and the rules (who may send, decide, take back, second answer, change after sending).
- Click-through on a built copy with made-up data as maker, both approvers and another Admin, computer and phone width: send, reject, correct, send again, change while waiting, approve, second answer, change after approval, take back, change approvers, switched off.
- The click-throughs of 013 to 016 again, tsc, quick release checks.
- Together with Kin/Rks 082, 083 and 085 (main 66d995b6), which changed the shared approval screen: all of it again.
- The same proforma is not drawn a second time when an approver comes from the invoice page. Opening takes about 3 seconds on the test machine.
- Not tested: live data, a real phone. Fedrex has no phone alerts; the bell and Home are the only notice.

## Undo
The website before it, then `3916_undo.sql`. The list of requests is lost; decisions stay on the proformas.
