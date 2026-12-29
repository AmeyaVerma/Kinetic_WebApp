# kr/083 One Approve that gives all three approvals (RKS and Kinetic)

**What changed.** On Invoice approvals, Siddharth's Approve gives every approval of a proforma that is still open, so it is final at once. Only for that one login. The other approvers keep their own step as before.

- Each approval given this way is recorded under Siddharth's own name. An approval already given, or pre-approved by the Final Checker, stays theirs.
- The other approvers' notices for that proforma are cleared once it is final.
- Reject works as before. A proforma changed after it was sent still has to be sent again.
- The approve window says whose approval the button also gives; the approvers card in Settings says so too.

**Database.** 4044 (undo: `4044_undo.sql`), before the website. It adds `rks_invoice_approval_rules.approves_all`, which no screen changes, and changes `_rks_appr_my_step`, `_rks_appr_json`, `rks_invoice_approval_decide`, `rks_invoice_approval_setup`, `rks_approver_settings`. **Functions.** None. Fedrex is not touched.

**Order.** On its own.

**Tested on a local copy.** Rules checked as Siddharth, Ameya, Capt. Khurana, Seema and Accounts; approve at RKS on a laptop and at Kinetic on a phone; reject, pre-approval, one approval already given, changed invoice, not an Admin any more, other company. SQL run, undone, run again. Type check, lint and build pass.

**Undo.** Revert the merge commit, then run `4044_undo.sql`. Approvals already given stay.
