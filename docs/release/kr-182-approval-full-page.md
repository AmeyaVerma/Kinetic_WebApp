# kr/182 Approving invoices: full page, and the buy

**What changed.** From 1024 px wide the approval panel has the height of its document and the page scrolls; the decision bar sticks to the bottom (`approvals/flow.css`, `useFlow`). On screens up to 860 px high the title and the folds start as one line. `DecideFacts` shows Buy and Freight margin while the approval waits. `lib/approvalBuy.ts` works them out: a figure that is not certain is not shown.

**Database.** Nothing. The buy tables are readable by Admins only, as before.

**Rules.** Admins see the buy while approving; staff never do. The margin is the one of the Rates card: final sell less buy less incentive.

**Order.** After kr/180.

**Tested.** `tests/approvals/buy.test.mjs`; in the browser at 1366x660, 1280x600, 1920x950 and on a phone, RKS and Kinetic, as Siddharth, Seema, Capt. Khurana and, without the buy, as Sudarshan and Chitra.

**Undo.** Revert the merge.
