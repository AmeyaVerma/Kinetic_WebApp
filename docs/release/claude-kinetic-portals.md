# For Release & QA: `claude/kinetic-portals` (26 Dec 2026)

The Kinetic customer portal follows the RKS rules (`docs/KINETIC_PORTAL_RULES.md`), for table bookings and freight forwarding. **Goes live only after** `claude/rks-portal-new-ui` and `claude/compassionate-darwin-roc6f3`, each by its own note. Both are already merged into this branch.

**What changed for Kinetic staff** (all behind the switch `portal_rules`)
- Customer's page, Portal: logins as at RKS, with Kinetic's name and address. Portal requests has a "Portal logins" tab for Admins. Approving a login request opens the customer's page, where the login is made.
- BL maker, step 4: "Customer approval". Send the draft, see the answer, or tick "Customer confirmed on mail". After issue: "Send to customer" for the BL. An Original goes as the scan copy.
- Documents tab and DO desk: "Send to customer" for the arrival notice and the DO. The desk marks "Customer asked for the DO". Cancelling a DO takes it off the portal.
- Booking, Invoicing: the Payment table with "Send to customer", "Customer says paid" and "Not in our bank". Older Zoho invoices are in their own list.
- Portal requests, Documents asked: "Check" shows the SI next to what is on the booking, with a tick per field, or the file. Accept puts it on the booking. Accept on an SI needs the Documents tick; a freight SI also "Shipment details: do". A rejected SI goes back to the customer's form. An SI is refused once the BL is issued.
- A paper that came from a customer is marked (new column `booking_documents.from_customer`) and never shows to an agent.
- Hold: the reason is picked from the fixed list; the note stays with us.
- Old unpaid detention is a line on the Release card. An Admin passes it with "Release before payment"; in freight with the early DO release. An unpaid detention proforma counts too.
- Older Zoho invoices on table bookings show to the customer as Paid, as the release rule counts them. Freight ones still show as owed.

**Database**, after 3620, each in one transaction with its proof: 3810, 3811, 3812, 3820, 3821, 3822, 3823, 3824. Then 3830, which turns it on.

**Order**
1. 3800 to 3804, then 3500 to 3620, as in their notes. All files from 3800 to 3830 were run in this order on a copy with default database settings: none stops.
2. 3810 to 3824. Nothing changes yet for Kinetic.
3. Edge function `portal-login-create`. `portal-download` does not change.
4. The web app.
5. 3830 last. From then on every House BL needs the customer's approval or the mail tick, and that tick is only in the new web app.

**Tested**
- Types, production build, `oxlint` (no errors), `node tests/portal/run.mjs`, `node tests/kinetic/run.mjs`, `portalStaff` and `features` tests.
- `bash tests/kinetic/kl-portal-db.sh <local copy up to 3620>`: 266 checks with the live schema and all files in order, every proof, a second run, and every undo in reverse.
- `bash tests/portal/kl-shared-db.sh` (RKS: the same 159 checks before and after; Kinetic: 83) and `bash tests/portal/pay-db.sh` (164), on a new Postgres.
- RKS answers for a made-up customer on the full schema: the same before and after, apart from the new key `portal_rules`.
- The customer screens in a browser against the real SQL with made-up data: home, bookings, Request DO, VGM, SI for both trades, approve, correction, invoices, part payment, a view-only login, another customer.
- The staff screens in a browser with made-up answers only, also without the Documents tick.
- After that, small screen fixes for Kinetic only: the grey box behind a back link, the menu highlight on phones, one colour for "Arrived".

**Not tested**
- The staff screens against the real database, and as a non-Admin.
- A real login and password, real file downloads, "View as" on Kinetic's own address.
- A freight paper going to the Documents tab, and the freight DO step after an early release.
- `tests/kinetic/release-rule-db` has one line ("portal words" in `gaps.sql`) that fails once 3824 is in: it calls an old customer function that 3824 closes. With 3830 on, more of its lines stop, because the BL waits for the customer. The freight part of that folder already failed on made-up data before these files.

**Undo**: 3830_undo first (everything is off again), then the previous web app, then 3824 to 3810 in reverse. 3810_undo deletes the record of what was sent to customers. 3822_undo renames accepted customer papers to "Internal: ...", so agents still do not see them.

## For the owner, before the first login
- KYC: no matched Kinetic customer has complete KYC, so no login can be made until the papers are in.
- Booking party: half of the table bookings have no linked booking party. Those do not show on the portal, and nothing can be sent on them except the BL draft.
- Ticks: who answers messages and checks papers needs Documents and Portal requests. Accepting files also needs the right to edit table bookings. Putting a freight SI on the shipment needs "Shipment details: do" (`rb.shipment.use`); six Kinetic logins have it.
- Tell staff about the new BL rule. It holds for customers without a login too: send the draft, then tick the mail.
- A detention invoice that staff send shows its total, because it has to be paid. No detention amount shows anywhere else.
- Kinetic has no sender address yet, so notices show on the portal only.
- Every Kinetic customer sees the old "Terms and privacy" prompt once. No terms are written on it unless Settings has them. RKS has no such prompt.
- An issued BL of type Original goes to the customer as the scan copy. Please confirm.
