# kr/083 Siddharth can approve for Seema and Capt. Khurana (RKS and Kinetic)

**What changed.** On Invoice approvals, one login (Siddharth) gets a list inside the Approve button: Siddharth (the default), Seema, Capt. Khurana. Each approval is given one at a time; Siddharth's own counts only as Siddharth's.

- It is recorded as given by Siddharth for that approver ("Seema (by Siddharth)"), never as if the approver had pressed it. Reject works the same way.
- The order stays: both checkers, then the Final Checker. An approver who has decided is no longer in the list. The others keep their own approval as before.
- The invoice stays open after an approval while another is still needed. The approver's notice is cleared once theirs is given.

**Database.** 4044 (undo: `4044_undo.sql`), before the website. It adds `rks_invoice_approval_rules.approves_for` (no screen changes it), `rks_invoice_approval_steps.for_name` and `rks_invoice_approval_decide_for`, and changes `rks_invoice_approval_decide`, `_rks_appr_json`, `_rks_appr_tell_next`. **Functions.** None. Fedrex is not touched.

**Order.** On its own.

**Tested on a local copy.** Rules checked as Siddharth, Ameya, Capt. Khurana, Seema and Accounts: nobody but Siddharth can; order, reject, pre-approval, stand-in while away, changed invoice, other company, not an Admin any more. All three approvals given at RKS on a laptop and at Kinetic on a phone. SQL run, undone, run again. Type check, lint and build pass.

**Undo.** Revert the merge commit, then run `4044_undo.sql`. Approvals already given stay, with "Given for ..." in the comment.
