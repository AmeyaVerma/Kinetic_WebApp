# For Release & QA: `claude/rks-portal-new-ui` (26 Dec 2026)

**What changed**
- Customer and agent portals (RKS and Kinetic) use the new ERP look.
- RKS customer portal: Pay now for one or several invoices, on Invoices and inside the shipment. Bank details from Settings, then the UTR. No gateway; nothing is marked paid by it.
- RKS booking, Invoicing tab: "Send to customer", "Customer says paid" (UTR and payment advice carried into Record payment), "Not in our bank". Debit notes now show in this Payment table too.
- RKS booking, Documents tab: tick "Customer confirmed on mail", then "Approve HBL draft". An answer with corrections shows only when the customer gives it on the portal.
- ERP-made invoices now have a PDF on the portal: the customer's copy is saved when staff press "Send to customer". When the invoice changes or becomes a Tax Invoice the old copy stops opening and a new one is saved.
- "Send to customer" opens on a proforma only once it is approved; before that it reads "Send after approval". Nothing reaches the customer without that press (the database refuses an unapproved one too, already live).
- A proforma changed after its approval leaves the portal until it is approved again.
- Fixed: portal totals added dollars to rupees and counted credit notes; the bell count stayed after "mark all as read".
- `CLAUDE.md`: the no merge, no deploy rule (same text as the other branches).

**Database**: `3800_portal_pay_now_and_hbl_by_mail.sql`, not applied. It adds 2 columns, 6 functions, and edits `approve_ff_doc_file`, `rks_portal_decide_hbl_draft`, `rks_send_hbl_draft_to_portal`, `tg_period_lock` and `rks_hbl_draft_reviews`. If a live function differs from what it expects, it stops and changes nothing (run it in one transaction). No edge functions.
`3801_portal_invoice_pdf.sql`, after 3800, not applied. It adds 7 functions and one storage rule (staff save into `booking-documents/<booking>/portal-invoices/`), and edits `rks_portal_invoices` and `portal_invoice_file`.

**Order**
1. Rolled-back run of 3800 then 3801 on live, with their proof files (every line `ok`). 2. Apply 3800, then 3801. 3. App.
App first is also safe: Pay now stays hidden and the tick says it is not switched on.
Later, once no old page is open: revoke `rks_portal_report_payment` from `authenticated`; the new page does not use it.

**Know before going live**: after 3800 an RKS HBL draft can be approved only once the customer has confirmed (mail tick or portal).

**Tested**: types, production build, `tests/portal`, `tests/kinetic`, layout, invoice and receipt rules, `bash tests/portal/pay-db.sh` (72 checks, throwaway database), and the screens in a browser with made-up data (portal on desktop, phone and dark; staff screens on desktop).

**Not tested**: 3800 and 3801 on the real database, a customer opening the PDF through the live download function, a real portal login (none exists), staff screens on a phone.

**Fails on main too**: `tests/layout/no-glow.test.mjs`; one oxlint error in `SendButton.tsx`.

**Undo**: put back the previous app, then `3801_undo.sql`, then `3800_undo.sql`.

## The 28 rules (docs/RKS_PORTAL_RULES.md), added later on 26 Dec

- SQL order: 3800, 3801, 3802, 3803, 3804 (proof after each; undo in reverse). Then deploy the edge function `portal-login-create`, then the web app. All three belong to one release: the new login card needs 3803 and the new function.
- 3802, customer side: which shipments show, hold reasons in customer words, any login answers an HBL draft and can correct it until the HBL is issued, HBL / arrival notice / DO only on "Send to customer", DO only after payment or an Admin release, the Tax Invoice needs its own press (until then the customer keeps seeing the paid proforma), no statement, no detention amount.
- 3803, staff side: Admins only, KYC first, 5 logins, temporary password that must be changed, requests for colleagues, unused logins, close all, activity, papers from the customer (accept or reject), alerts, "View as" (read only, enforced in the database).
- Checks: `bash tests/portal/pay-db.sh` (164 on a throwaway Postgres), `node tests/portal/run.mjs`.
- Not tested: the live database, the edge function itself, a real login. Try these first with one login, mark it as a test login afterwards (the portal start date then goes back by itself): add, sign in with the temporary password, change it, View as, HBL answer, a paper, close.
- Live today: only 2 RKS customers have complete KYC and 26 need none, so rule 5 stops logins for the others until their papers are in.
- No customer gets a login until Siddharth names the first ones.
- 3804: `rks_portal_sheet()`, the customer sheet on the portal home page (open bookings only). Without it the home page keeps its short list.

## After the independent check, 26 Dec (all in the same SQL files, none was applied yet)

- An Admin's early DO release (the "DO released to CHA" tick with its reason) now lets the DO go to the customer; before, nothing did. An unpaid debit note holds the DO too.
- A booking closed with Close booking counts as closed on the portal. "DO ready" shows only once the DO is sent. The hold reason shows in the lists as well.
- A draft the customer corrected cannot be ticked or sent again; the corrected draft is uploaded first.
- KYC and the login limit hold in the table itself, so Permissions, Portal logins cannot pass them; at RKS that page links agents only.
- A new password, "allow one more" and "close all" are for Admins in every company. A used login request no longer comes back after the login is removed.
- "View as customer" sits behind the Admin's own second step, and its Log out only closes the view.
- `portal-login-create` must be deployed before the web app: with the old one the card says that the password is missing.
