# For Release & QA: `claude/rks-portal-new-ui` (26 Dec 2026)

**What changed**
- Customer and agent portals (RKS and Kinetic) use the new ERP look.
- RKS customer portal: Pay now for one or several invoices, on Invoices and inside the shipment. Bank details from Settings, then the UTR. No gateway; nothing is marked paid by it.
- RKS booking, Invoicing tab: "Show on portal", "Customer says paid" (UTR and payment advice carried into Record payment), "Not in our bank". Debit notes now show in this Payment table too.
- RKS booking, Documents tab: tick "Customer confirmed on mail", then "Approve HBL draft". An answer with corrections shows only when the customer gives it on the portal.
- Fixed: portal totals added dollars to rupees and counted credit notes; the bell count stayed after "mark all as read".
- `CLAUDE.md`: the no merge, no deploy rule (same text as the other branches).

**Database**: `3470_portal_pay_now_and_hbl_by_mail.sql`, not applied. It adds 2 columns, 6 functions, and edits `approve_ff_doc_file`, `rks_portal_decide_hbl_draft`, `rks_send_hbl_draft_to_portal`, `tg_period_lock` and `rks_hbl_draft_reviews`. If a live function differs from what it expects, it stops and changes nothing (run it in one transaction). No edge functions.

**Order**
1. Rolled-back run of 3470 on live, with `3470_proof.sql` (every line `ok`). 2. Apply 3470. 3. App.
App first is also safe: Pay now stays hidden and the tick says it is not switched on.
Later, once no old page is open: revoke `rks_portal_report_payment` from `authenticated`; the new page does not use it.

**Know before going live**: after 3470 an RKS HBL draft can be approved only once the customer has confirmed (mail tick or portal).

**Tested**: types, production build, `tests/portal`, `tests/kinetic`, layout, invoice and receipt rules, `bash tests/portal/pay-db.sh` (51 checks, throwaway database), and the screens in a browser with made-up data (portal on desktop, phone and dark; staff screens on desktop).

**Not tested**: 3470 on the real database, a real portal login (none exists), staff screens on a phone.

**Fails on main too**: `tests/layout/no-glow.test.mjs`; one oxlint error in `SendButton.tsx`.

**Open**: ERP-made invoices have no PDF stored for the portal, so customers see the amount but no PDF button.

**Undo**: put back the previous app, then `3470_undo.sql`.
