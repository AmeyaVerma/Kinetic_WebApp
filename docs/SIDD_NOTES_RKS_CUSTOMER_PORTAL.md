# RKS customer portal on rks.shippingdesk.in (features 19 Dec 2026, section 4)

Approved by Siddharth in the main chat on 19 Dec ("Add the portals", "Go with this"); started here on "Start both builds".
Builds on the portal already on main and live (SQL 1200-1213, `src/pages/rks/portal/RksPortal.tsx`). RKS gets the
customer portal only (no agent portal). Screens follow the Dec 14 mockups; no redesign.

## What this adds

| Part | Where |
| --- | --- |
| Staff add a portal login from the party page (RKS party page, Portal tab, "Customer portal logins"): name, work email, role. List with last sign-in, role change, Remove. Admin only (or staff given the customer portal tick). | `src/components/customers/PortalLoginsCard.tsx`, edge function `portal-login-create`, SQL 1620 `portal_staff_login_precheck` / `_finish` / `portal_staff_logins` / `_role` / `_remove` |
| No mail is sent. The login is made with `createUser` (sends nothing); the invite mail is queued in `notification_outbox` (`portal_invite`, Queued, from system@rks-global.com) for when ERP mail is on. Until then the customer opens rks.shippingdesk.in and uses Forgot password. | 1620 `portal_staff_login_finish` |
| Portal logins made by staff do not count toward the 50-account cap, and customer/agent profiles no longer count either: the cap stays a cap on staff logins. | 1620 `handle_new_user` (app metadata `sd_portal_login`, which only the service role can set) |
| Logins on rks.shippingdesk.in only. An RKS customer who signs in anywhere else (www, the vercel.app name, kinetic.) gets a page pointing to rks.shippingdesk.in and no data. kinetic. and fedrex. already refuse RKS customers at sign-in (`portal_login_check`). | `portalHostAllowed` in `src/lib/portalHost.ts`, `WrongAddress` in `src/pages/ExternalPortal.tsx` |
| Pay now (Siddharth, 26 Dec; replaces "no Pay now" of 19 Dec): no gateway. Tick one or several invoices, on Invoices or inside the shipment, see the bank details from Settings, transfer, enter the UTR now or later. Finance gets a bell notice and still records the payment (SQL 3800). | `PayNow.tsx`, `BookingInvoicingTab.tsx`, `RksPaidSidebar.tsx` |
| HBL draft confirmation (26 Dec): staff tick "Customer confirmed on mail", then our approval; the database refuses our approval before theirs. An answer with corrections shows when the customer gives it on the portal (SQL 3800). | `DocumentsView.tsx`, `hblDraftReview.ts` |
| Receipts tab on Invoices and payments, read from the payment build's `portal_receipts()` (SQL 1600s, numbered receipts). Empty until that SQL is live; the receipt PDF button follows its `downloadReceiptPdf`. | `loadRksReceipts` in `rksPortal.ts` |
| Statement of account, PDF and Excel, any date range (default: this financial year). Published Tax Invoices, debit and credit notes, payments, TDS and advances; never a proforma, an unpublished invoice or one held for a TDS letter (1521). INR running balance with opening and closing. | 1620 `rks_portal_statement`, `statementPdf` / `statementExcel` in `rksPortal.ts` |
| Detention running per box on the shipment page: free until and days left, or days over free time and the amount running (line slabs, the same figures as the staff Detention page). No line name. | 1620 `rks_portal_detention`, `boxLine` in `rksPortalCalc.ts` |
| Ask for a booking on Shipments: opens a request with the topic "Booking request" (the Requests screen, no new form, as the mockups have it). | `RksPortal.tsx` |

## Steps outside the code

- Vercel: rks.shippingdesk.in, kinetic.shippingdesk.in and fedrex.shippingdesk.in are already on the project and verified (checked 19 Dec). No DNS step is left for the address itself.
- Supabase Auth > URL configuration: add `https://rks.shippingdesk.in` to Redirect URLs, then set `VITE_SUBDOMAIN_REDIRECTS=1` in Vercel, so a Forgot password link comes back to rks.shippingdesk.in. Until then the link lands on www.shippingdesk.in: the customer sets the password there, sees the "your portal has its own address" page, and signs in at rks.shippingdesk.in.
- Edge function `portal-download` on live is an old version (v4) without the RKS document branch, so RKS portal document downloads fail until it is redeployed from main.

## State when stopped (19 Dec 2026, 12:51 PM IST: Siddharth stopped this build; Ameya builds the portals from the handoff pack)

On main and live:
- 9b091f3 and d9390d6: the screens and helpers above (PortalLoginsCard, address lock, Receipts tab, statement PDF and Excel, detention per box, Ask for a booking, Pay now removed). They are in the deployed app.
- Edge function `portal-download` redeployed from main (v5): RKS portal documents and HBL drafts open again (live had v4 without those branches).
- Edge function `portal-login-create` (v1) deployed. It calls SQL 1620, which is NOT on live, so Add portal login answers with an error until 1620 is applied.

Not done:
- SQL 1620 (`supabase/migrations/1620_rks_customer_portal.sql`, with `1620_proof.sql` and `1620_undo.sql`) is NOT applied to live. Its proof never ran: the database tool's confirmation went unanswered twice. Without it: the staff login card lists nothing and cannot add, the statement download and the detention line per box show nothing or an error. Apply it (proof first) or remove those screens.
- Receipts tab reads `portal_receipts()` from the payment build (SQL 1600s, not live when stopped).
- Make payment page per invoice (amount, bank details, UTR now or later; Siddharth 12:45 PM IST) was handed to the payment build, not built here.
- Supabase Auth redirect URL https://rks.shippingdesk.in and `VITE_SUBDOMAIN_REDIRECTS=1` in Vercel, so Forgot password links return to the RKS address.
- No customer portal logins exist on live (portal_accounts empty when checked).
