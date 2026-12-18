# Customer and agent portals: build plan

Source: Siddharth's "Portal dev pack, RKS customer and Kinetic customer and agent" (14 Dec 2026) and the overview
"ShippingDesk portals: how customers and agents log in" (12 Dec 2026). Branch: `claude/portals-kinetic-rks`.
Nothing here is applied to the live database or deployed. SQL is in numbered files with a `_proof.sql` companion.

## 1. What exists today (read from the repo, main 60c01cf)

| Area | Today |
| --- | --- |
| Portal identity | `portal_accounts` (user, tenant, kind customer/agent, party_id or agent_id, portal_role Admin/Booker/Viewer, is_test). Unique on (user_id, tenant_id) since 0074, so the table already allows one login per company. |
| Which company a portal user is in | `auth_tenant_id()` (0267): staff use `profiles.active_tenant_id` / first membership; portal users have no membership, so they fall back to `profiles.tenant_id`. **This is the "one email, one company" limit.** |
| Helpers | `portal_kind()`, `portal_party_id()`, `portal_agent_id()`, `portal_role()`, `portal_can_see_booking()` all read `auth_tenant_id()`, so fixing that one function fixes all of them. |
| Kinetic portal | `ExternalPortal` -> `KlPortal` (customer and agent, tabbed pages) reading `kl_portal_*` RPCs (1010). |
| RKS portal | Only the legacy tabbed portal and the HBL draft review functions (`rks_portal_hbl_drafts`, `rks_portal_decide_hbl_draft`, 0650). No portal read path on `ff_shipments`. |
| Host name | `hostCompanyKind()` and `loginBrand()` already map `kinetic.*`, `rks.*`, `fedrex.*` to a company and brand the login page. |
| Login | One `LoginPage` on every host. Portal users and staff sign in on the same page. Root `shippingdesk.in` shows the login form. |
| Sessions | Supabase keeps the session in `localStorage`, which the browser keeps per origin, so `kinetic.shippingdesk.in` and `rks.shippingdesk.in` already have separate sessions. Nothing is stored on `.shippingdesk.in`. |
| Password reset | `resetRedirectUrl()` sends every `*.shippingdesk.in` reset to `https://shippingdesk.in`. |
| Edge functions | `portal-download`, `sign-document`, `invite-member` build a client from the caller's token. Their CORS list does not allow extra headers. |

## 2. What changes (from the pack)

1. **The subdomain decides the company.** The app sends `x-sd-company: kinetic | rks | fedrex` with every database call
   when a portal user is signed in on a company subdomain. `auth_tenant_id()` reads that header first and returns the
   company only if the user has a portal login (of a kind that company offers) or a staff membership there. Otherwise
   it returns null and every policy refuses. No header: today's behaviour, unchanged.
2. **Login checks the company.** After the password is accepted on a company subdomain, `portal_login_check(code)`
   answers customer, agent, staff or nothing *for that company only*. Nothing means sign out at once and show
   "Email or password not recognised for RKS Global Logistics" with a "Booking with another company? Choose company"
   link. It never says where else the email exists. Agent logins only work on Kinetic; Fedrex takes staff only.
3. **Company picker.** A page of company cards with no login form. Lives at `/companies` on every host now; becomes the
   root page of `shippingdesk.in` once DNS is ready (switch `VITE_ROOT_PICKER=1`).
4. **Branding per subdomain.** Page title ("RKS Global Logistics · Customer portal"), favicon, colours, logo, "Powered
   by ShippingDesk" in the footer. RKS teal #0E8C80, Kinetic indigo #4B50C8 (open decision Q6).
5. **Portal shell.** Left rail 232 px (navy #0F1B2D), top bar 60 px, menus per portal, bottom bar on phones,
   lists with search, 25-row paging and empty states.
6. **Status labels.** One lookup from internal statuses to the ten outside labels (Requested ... Cancelled); hold and
   cancel reasons never shown.
7. **RKS customer data path.** Read-only RPCs that return only the columns the screens list, for rows where
   `rks_portal_owns_ff()` is true; LCL houses only, never the consol parent; `is_test` rows hidden.
8. **New write paths.** Report a payment (`portal_report_payment`), general requests without a booking, agent gate move
   with EIR, agent BL change request.
9. **Emails per company.** Invite, reset, HBL draft and booking emails from the company's own sender, subject starting
   with the company name, links to the company subdomain.

## 3. Database work (all new files, numbers 1200 to 1219, above main's highest 1185 and clear of open branches)

| File | What |
| --- | --- |
| 1200_portal_company_lock.sql | `tenants.portal_code`, `tenants.portal_kinds`; `request_company_code()`; `auth_tenant_id()` reads the header first; `company_access_kind()` (closed helper); `portal_login_check(code)`. The picker is a fixed page, so it needs no database call. |
| 1201_rks_portal_reads.sql | RKS customer reads: `rks_portal_shipments()`, `rks_portal_shipment(ref)`, `rks_portal_documents()`, `rks_portal_invoices()`, `rks_portal_home()`. Security definer, named columns only, booking party only. |
| 1202_portal_report_payment.sql | `portal_report_payment(invoice, paid_on, amount, reference, proof_path)`: status "Payment sent", staff confirm. |
| 1203_portal_threads.sql | Requests and messages for every portal (pack R08, KC10, KA11): `portal_threads` (owned by a customer company through `party_id` or by an agent through `agent_id`, never both; linked to an RKS shipment or a Kinetic booking), `portal_thread_messages` with up to 5 files each in the private bucket `portal-request-files`; `portal_threads_list`, `portal_thread_messages_list`, `portal_new_thread`, `portal_reply`, `staff_portal_reply` (internal notes never reach the portal). |
| 1204_portal_roles.sql | Portal roles Admin, Operations, Accounts, Gate moves (agents only) and Viewer (read only). Booker becomes Operations. `portal_role_can(area)` checks every portal write, including the older 0650 and 1010 functions. |
| 1205_kl_agent_gate_move.sql | Not needed: `kl_agent_report_gate_move` (1010) already takes the EIR and refuses a box that is not at the agent's port. |
| 1206_kl_agent_bl_request.sql | Not needed: the agent portal already sends HBL change requests through `kl_portal_request` (1010). |
| 1207_portal_emails.sql | `company_email_settings` per company (RKS: system@rks-global.com; Kinetic: sender empty until Q5). `portal_notify()` adds the bell row and, when the login's toggle is on, an outbox email with the company's sender, subject prefix and subdomain link. Email toggles per type (`portal_email_prefs`, `set_portal_email_pref`). First event: a staff reply on a request or agent message. Nothing is sent: the outbox waits for a sender service. |
| 1208_portal_payment_proofs.sql | Private bucket for payment proof files: a customer uploads only for its own unpaid published invoice; staff of the company read them. |
| 1209_portal_profile.sql | Company profile (R09, KC11, KA12): `portal_profile()` with IEC, GSTIN and PAN masked; KYC papers a customer sends (`portal_kyc_add`, staff `staff_kyc_decide`); saved parties for Kinetic customers; `portal_invite()`. Also closes a gap from 0016: a portal login could read any party's folder in `party-documents`; now only its own `<party>/portal/` folder. |

Each file comes with `NNNN_proof.sql` (read-only checks to run after applying) and is applied by DEV in number order.

## 4. How this relates to the two-device fix

The open "send the chosen company in a request header" plan and this lock are the same mechanism. This branch adds
the header, the SQL that reads it, and turns it on **for portal users only**. Staff keep today's
`profiles.active_tenant_id` path untouched. When the two-device fix is approved it only has to (a) send the same
`x-sd-company` header for staff too and (b) remove the realign, retry and focus-reload patches. The SQL already
accepts the header for a staff membership, so no second change to `auth_tenant_id()` is needed. Whoever builds the
two-device fix should build on 1200, not write another `auth_tenant_id()`.

## 5. Phases

| Phase | Contents | State on this branch |
| --- | --- | --- |
| 1. Subdomains and login | Host-to-company, header, 1200, login company check, wrong-company message, picker, per-subdomain title and favicon, reset link to the same subdomain (behind a switch), edge functions accept and forward the header. | Built and checked (type-check, lint, build, offline tests pass) |
| 2. Portal shell | Branded rail and top bar, menus per portal, phone bottom bar, shared table/paging/empty state, status labels. | Built and checked |
| 3. RKS customer core | 1201 reads, Home, Shipments, Shipment detail, HBL draft (existing functions), Documents, Invoices and payments (1202). | Built and checked. The new screens show only once 1201 is applied; until then RKS customers keep today's portal. Payment proof upload, Requests, Company profile and Notifications are not built yet (phase 5). |
| 4. Kinetic customer core | Home, Bookings, Booking detail, HBL draft, Documents, Invoices inside the new shell, reading existing `kl_portal_*` and portal policies. | Built and checked: the Kinetic customer portal now sits in the new frame with one address per page; its screens are today's. The agent portal keeps its old header until phase 7. |
| 5. Requests and notifications | Both companies, 1203, per-company emails 1207. | Built and checked for all three portals: Requests (Messages for agents) with files, Notifications, Company profile and KYC, staff page "Customer portal requests", payment proof upload (1208). Emails are prepared (1207); only the Kinetic sender (Q5) and the sending service are left. The rest of the section 10 events are in 1211 (prepared, checked on the scratch copy, not on live): booking updates, HBL draft and issued, ETA and sailed, arrival notice, DO, upload decided, invoice published, due and overdue reminders (`portal_send_reminders()`, to schedule once mail works), payment confirmed, gate moves and BL changes decided. 1213 (branch claude/portals-pdf-rest, checked on the scratch copy, not on live) adds the last two: box free days (daily job `portal_free_day_alerts()` at 09:00 India time; 2 days before and once past, no amounts) and documents asked from a login (table `portal_doc_asks`; staff ask under Portal requests > Documents asked; each ask is a request thread the login answers with the file; "Asked from you" tab and waiting banner on all three Documents pages). Still not wired: statement ready (Q2); invite and password reset are Supabase Auth mails. |
| 6. Kinetic customer extras | Request a booking, Boxes with me, Company profile, saved parties, invites. | Built and checked: pages by role, Requests, Notifications, Company profile with saved parties and invites. Request a booking (KC04) and Boxes with me (KC07) are redesigned on branch claude/portals-pdf-rest: route and dates (direction, NVOCC or freight forwarding, ports from the port list, place of stuffing, ready date), boxes and cargo (HS code lookup, hazardous and clean box), parties, summary with what happens next, Save draft (this device only), MSDS and DG declaration required for hazardous cargo and sent as one request with the files; Boxes with me has the three counters, Return to (1213 `kl_customer_box_depots()`), return-by date and Ask for more days (opens a request on that booking). Booking requests still create an NVOCC booking request; the service choice travels in the request for sales to see. Saved parties fill Shipper, Consignee and Notify party on the booking request form (sent as `shipper`, `consignee`, `notifyParty`, which approve_booking_request reads). |
| 7. Kinetic agent portal | Login at /agent/login, Home, Bookings, Booking detail, Boxes and gate moves (1205), BL requests (1206), Documents, Messages, Profile. | Built and checked: /agent/login, Home, Boxes, Gate moves, Booking requests, BL requests, Messages, Notifications, Profile and users, all under /agent. Gate moves and HBL changes reuse 1010. Documents (/agent/documents): From Kinetic (booking_documents on the agent's bookings, invoices never shown) and Uploaded by you; files open through portal-download `booking_document_id`, which needs the function redeployed (DEV). |
| 8. After open decisions | My agreement, Statements, statement download, detention amounts (Q1 to Q3). | Waiting on Siddharth |

## 6. Steps for Ameya / DEV (not done by Claude)

1. Vercel project kinetic-web-app: add `kinetic.shippingdesk.in`, `rks.shippingdesk.in`, `fedrex.shippingdesk.in`.
2. GoDaddy DNS for shippingdesk.in: a CNAME for each of kinetic, rks, fedrex to the target Vercel shows. Wait until Vercel shows each valid.
3. Supabase Auth > URL configuration: add the three subdomains to Redirect URLs. Then set `VITE_SUBDOMAIN_REDIRECTS=1` in Vercel so resets go back to the subdomain they came from.
4. Apply 1200, 1201, 1202, 1203, 1204, 1207, 1208 and 1209, in that order, on a Supabase branch first; run each `_proof.sql`.
5. Redeploy edge functions `portal-download`, `sign-document`, `invite-member` (they now allow and forward `x-sd-company`), then set `VITE_FUNCTIONS_COMPANY_HEADER=1` in Vercel.
6. When the subdomains work, set `VITE_ROOT_PICKER=1` so `shippingdesk.in` shows the company cards and no login form. **This moves staff sign-in to the company subdomains, so tell staff first.**
7. Add the RKS logo as `public/brand/rks.png` (the picker and portal rail show the name until it exists).
8. Email: confirm `system@rks-global.com` for RKS and pick the Kinetic sender on kintlog.com (open decision Q5). An Admin sets it with `set_company_email_settings`. Then choose a sending service and build the sender that reads Queued rows from `notification_outbox` (rows wait as Queued for RKS and Skipped for Kinetic until then).

### Deliberate differences from the pack

- **Customer payment reports** (1202) go in new `invoices.reported_*` columns, not in the staff `paid_*` columns. A
  customer saying "I have paid" never marks an invoice paid; staff still do that after checking the bank. The invoice
  shows under "Payment sent" meanwhile.
- **Wrong password on a company subdomain** reads "Email or password not recognised for {company}." for everyone,
  staff included, so the page never tells whether the login works at another company.

## 7. Open decisions (from the pack, unchanged)

Q1 customer statement; Q2 agent agreement and statements; Q3 detention amounts; Q4 one password across companies
(assumed yes); Q5 Kinetic sender; Q6 colours; Q7 portal.kintlog.com / portal.rks-global.com (later); Q8 RKS booking
requests (no).

## 8. Tests to run once applied (pack section 13)

Netco login at both companies with one email; Kinetic-only customer on rks.shippingdesk.in is refused with no hint;
hand-edited header still shows nothing from a company without a login; logout on one subdomain leaves the other;
resets and invites link to their own subdomain; only the booking party Admin or Operations approves an HBL draft;
an RKS file cannot be downloaded on the Kinetic subdomain; agent logins refused on rks and fedrex; LCL customer sees
its own house only; hold and cancel show no reason; agent gate move at another port refused; search returns only
openable rows; root shows only company cards.
