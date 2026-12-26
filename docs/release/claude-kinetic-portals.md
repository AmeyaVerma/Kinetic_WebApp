# For Release & QA: Kinetic customer portal (branch `claude/kinetic-portals`, SQL 3810 to 3830)

26 Dec 2026. Built and tested on local copies. Nothing of it is live. It waits for the owner's yes and for Release & QA. Rules: `docs/KINETIC_PORTAL_RULES.md`. Tested on the ERP branch at `6fc335ed`.

**It goes after two others**: the ERP branch (SQL 3500 to 3758, `claude-compassionate-darwin-roc6f3.md`), then the RKS portal (3800 to 3804, `claude-rks-portal-new-ui.md`). Both are in this branch.

## What changed for Kinetic (all behind the switch `portal_rules`)
- Customer's page, Portal: logins as at RKS. Portal requests has a "Portal logins" tab for Admins.
- BL maker: the customer approves the draft on the portal, or staff tick "Customer confirmed on mail". Without that no House BL goes up for approval or out. A new version needs a new answer. After the issue nothing is answered any more.
- Home and booking show the customer's real answer per House BL: send the draft, waits, correct it, send again.
- After the issue: "Send to customer". The customer gets the signed file; an Original goes as the scan copy. BLs that were amended or issued before the ERP release are sent from More.
- Arrival notice and DO: "Send to customer" on the Documents tab and the DO desk. Cancelling a DO takes it off the portal.
- Payment table with "Send to customer", "Customer says paid", "Not in our bank". Older Zoho invoices are in their own list. The invoice PDF opens for the customer only after "Send to customer", also straight from the file store.
- Customer's SI and papers: checked under Portal requests. The SI form stands beside the BL only after Accept.
- Hold: the reason comes from the fixed list, the note stays with us.
- Old unpaid detention holds BL and DO until paid or passed by an Admin. A later one holds again.
- Freight: a House BL or DO that the old button already showed is checked again by 3830. One that does not pass is taken back without a notice; staff send it again. The rules for invoice files, unsent Tax Invoices, step names, money notices, the login limit and "View as" are as in the RKS note.
- Booking party changed or parties merged: papers, drafts and answers of the old customer are taken back. A first party on a booking without one keeps the mail tick.

## Order
1. The ERP branch to the end of its note, switches included. Before 3830 these must be on: `hold_reasons` (3699), `bl_auto_sign` (3721), `bl_approval_screen` and `bl_si_compare` (3749). 3830 does not check them.
2. 3800 to 3804 with their proofs.
3. 3810, 3811, 3812, 3820, 3821, 3822, 3823, 3824. Each in one transaction, then its proof in `supabase/proofs/`. Nothing changes yet for Kinetic, but 3824 closes four old customer calls that no page of this branch uses. **3801, 3811 and 3820 change rules on the file storage: use the role that owns the storage tables.**
4. Edge function `portal-login-create`, once, before the web app. `portal-download` does not change.
5. The web app.
   **Before 3830: issue the House BLs that wait for or have the Admin's approval that day.** After it they need a customer draft first, and sending one takes the approval off.
6. 3830, last, once the web app is live: from then on a House BL needs the customer's answer or the mail tick, and only the new page has that tick. It stops and names them if any of 3800 to 3804, 3810 to 3812 or 3820 to 3824 is missing.

**Between 5 and 6** Kinetic staff keep their screens, but for these:
- Customer's page, Portal: the "Portal logins" card is not there until 3830. No Kinetic customer login exists yet.
- Freight, Documents tab: the buttons say "Send to customer" and "Take back from customer" instead of the old words, and the customer's answer to the HBL draft has its own card. Approving works as before. The mail tick comes with 3830.
- Portal requests: some words and the Reject button of customer papers are new.

## Tested
- `bash tests/kinetic/kl-portal-db.sh <local copy up to 3758>`: 3800 to 3830 in order with default settings, all proofs, second runs stop, undos in reverse give the same database back. 363 cases as every role, two cases with two people at the same moment, the switch off, and 3830 stopping when a file is missing. The ERP's code is still in all 70 functions we change.
- `bash tests/portal/kl-shared-db.sh`: RKS the same 186 checks before and after 3810 to 3830, Kinetic 85. `bash tests/portal/pay-db.sh`: 194.
- `bash tests/portal/portal-answers-db.sh <same copy>`: no login reads a planted secret, RKS answers the same with and without the Kinetic files.
- Types, lint, build, all 88 suites that need no copy of the database (74 without a local Postgres).
- The ERP's suites on a copy (31 of `scripts/test-release.mjs --db`), once without and once with our files, with made-up bookings and staff. The local copy has no real rows, so 15 suites pass to the end and 16 stop or fail on missing rows, with and without our files alike. Run all of them on a copy with real rows.
  - With the rules switched off: the same result for all 31.
  - With the rules on, these stop or differ because the owner's rules hold: `kl-bl-maker`, `bl-auto-sign`, `bl-ui`, `release-rule`, `whole-way` (the customer has not approved the draft), `kl-roles` and `release-rule/gaps` (old calls closed by 3824), `features` (a portal login also hears of `portal_rules`).
  - So for Release & QA: on the copy with 3830 run `psql -v ON_ERROR_STOP=1 -d <copy> -f tests/portal/rules-off.sql` first, then the ERP's command. Never on the live database.
  - `tests/release/fedrex-db.sh`: 4,071 Fedrex answers, all the same with and without our files (rules off, made-up rows).

## Not tested
- The live database, storage and real rows; the edge function; a real login, password and download; "View as" on Kinetic's own address.
- The staff screens against the real database, and as a non-Admin. The screens after the join with the ERP in a browser.
- The ERP suites on real rows, see above.

## Undo
**Kinetic alone: run only `3830_undo.sql`.** The rules are off again, the screens follow by themselves, and what 3830 took back shows again, unless a newer version was sent since. Keep the web app: the one of before also takes away the RKS portal. The other files change nothing for Kinetic without 3830, but 3824 keeps the four old customer calls closed.

Everything, RKS too: 3830_undo, then the web app of before, then 3824, 3823, 3822, 3821, 3820, 3812, 3811, 3810 (`_undo.sql`). RKS after that by its note, the ERP last. 3810_undo deletes the record of what was sent to customers. 3822_undo renames accepted customer papers to "Internal: ...", so agents still do not see them.

## For the owner, before the first login
- KYC: on 26 Dec no matched Kinetic customer had full KYC. No login until the papers are in.
- Half of the table bookings had no linked booking party. They do not show on the portal.
- Checking papers needs the ticks Documents and Portal requests. Accepting also needs the right to edit the booking; a freight SI needs "Shipment details: do".
- Tell staff about the BL rule. It holds for customers without a login too: send the draft, then tick the mail.
- A detention invoice that staff send shows its total, because it has to be paid. No detention amount shows elsewhere.
- Kinetic has no sender address yet, so notices show on the portal only.
- Every Kinetic customer sees the old "Terms and privacy" prompt once.
- An Original goes to the customer as the scan copy. Please confirm.
- An older invoice PDF that staff attached by hand opens as before; only the PDFs made by the ERP follow the new store rule.
