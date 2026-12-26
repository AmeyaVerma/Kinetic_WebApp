# For Release & QA: RKS customer portal (branch `claude/kinetic-portals`, SQL 3800 to 3804)

26 Dec 2026. Built and tested on local copies. Nothing of it is live. It waits for the owner's yes and for Release & QA. Rules: `docs/RKS_PORTAL_RULES.md`. Tested on the ERP branch at `6fc335ed`.

**It goes after the ERP branch** (`claude/compassionate-darwin-roc6f3`, SQL 3500 to 3758, already merged into this branch). 3800 stops by itself when the ERP files are not there.
**3800 to 3804 can go without the rest.** 3810 to 3830 are the Kinetic portal and have their own note (`claude-kinetic-portals.md`). Without them nothing changes for Kinetic's customers.

## What changed
- New look of the customer and agent portals (RKS and Kinetic). Customer sheet on the home page (3804).
- Pay now for one or several invoices: bank details, then the UTR. No gateway, nothing is marked paid by it. The old single call follows the same rules, so it can stay.
- Staff, Invoicing tab: "Send to customer", "Customer says paid", "Not in our bank". A proforma shows only once approved, and leaves the portal when it is changed afterwards. A Tax Invoice needs its own press.
- HBL draft: the customer approves on the portal, or staff tick "Customer confirmed on mail". Only then do we approve it. A draft with a correction waiting is replaced first. The HBL is not sent on the portal before the newest draft of the booking is approved: a newer draft that was only uploaded holds it too. The step "BL released" itself is not refused. Once the HBL is issued, no draft is answered any more.
  - This also holds for RKS customers without a login: tick the mail. Tell staff. The Tax Invoice at RKS does not wait for it.
  - The tick needs "Share a document with the customer portal". Who has it is the owner's decision; without it the box is grey and says why.
- HBL, arrival notice and DO reach the customer only on "Send to customer". The DO waits for payment. Only an Admin's early release passes it, and only for the invoices of that moment: a later one holds the DO again.
- A HBL or DO that the old button already showed to an RKS customer is checked again by 3802. One that does not pass is taken back, without a notice, and kept in `portal_docs_taken_back`. Staff send it again. On 26 Dec none was visible on live.
- An invoice as a file (freight, local) goes out only when every invoice of that kind on the booking is approved. If one is not, or is changed later, the file is hidden until it is, and the Documents tab tells staff so with the reason. Detention and repair invoices count as local.
- A Tax Invoice that is made but not sent yet shows its proforma number everywhere, without PDF and receipt, also in the older list and the refusals of Pay now.
- Customers no longer get our internal step name, only Booked, Gated in, Sailed, Arrived or Delivered.
- Money notices (invoice sent, paid, payment not found) go only to logins that see invoices: Admin and Accounts.
- Booking party changed on a booking: papers, drafts and answers of the old customer are taken back. Send them again. The same happens to the bookings of two parties that are merged.
- Logins: Admins only, full KYC, 5 per customer, temporary password, new password, close all, "View as" (read only). A merge that would move logins to a customer without full KYC, or over the limit, is refused.
  - Only an Admin changes the login limit. A new password leaves history (who, for whom). The first `view_as_portal` (0122, no page uses it) is for Admins only at RKS; agents and Fedrex as before. A login request always starts as waiting.
  - "Close all logins": the portal opens nothing for them any more. The sign-in account itself stays, and the page now says so.
- When the portal does not open, an RKS or Kinetic customer sees that, with "Try again" and "Sign out". The old page with the statement is never shown to them. Fedrex and agents keep theirs.
- No statement of account on the portal (rule 21; owner, 26 Dec: hidden for now, decided later). 3802 needs the ERP's 3735 first and takes over its two conditions: from then on `_portal_no_statement` alone decides, for both calls. To give it back, let it answer false.
- 3803 changes `_portal_staff_can` in the text of the ERP's 3451, so 3451 runs first.
- A portal login no longer gets answers from inner staff calls (what blocks closing, missing papers, open invoices of others).

## Order
1. Everything of the ERP branch, its note to the end: function `sign-document`, database, website, its switches, 3693, `analyze`.
2. 3800, 3801, 3802, 3803, 3804. Each in one transaction. After each its proof in `supabase/proofs/`: every line ends with `ok`. **3801 changes a rule on the file storage, so it needs the role that owns the storage tables**, as for the ERP files.
3. Edge function `portal-login-create`. It has to be there before the web app.
   No logins are added between this function and the web app: the page of before never shows the temporary password.
4. The web app. While Kinetic's rules are off (no 3830), Kinetic Admins do not see the "Customer portal logins" card.
Try first with one login, then mark it as a test login: add, sign in with the temporary password, change it, View as, answer a draft, send a paper, open a PDF, close.

If the ERP and this go in one evening, the website is built once from this branch: ERP database files, 3800 to 3804, both functions, the website, then the ERP's switch files and 3693. This order was not rehearsed; the plain one above was.

## Tested
- `bash tests/kinetic/kl-portal-db.sh <local copy up to 3758>`: 3800 to 3804 alone with default settings: proofs, a second run stops, undo in reverse gives the same database back. 116 cases as customer and staff. The ERP's code is still in all 43 functions we change.
- `tests/flow/hbl-draft.sql` (part of `tests/flow/rks-day.sh`): the HBL draft from upload to HBL as the documents desk, RKS and Kinetic, 13 steps each, on made-up staff. The rest of `rks-day.sh` needs a copy with the real staff.
- `bash tests/portal/pay-db.sh`: 194 checks. `node tests/portal/run.mjs`. Types, lint, build and all 88 suites that need no copy of the database (74 without a local Postgres) of `scripts/test-release.mjs --quick`.
- `bash tests/portal/portal-answers-db.sh <same copy>`: no login reads a planted secret (MBL, agent, vendor, our notes). RKS staff read the same as before, but for the calls that are meant to differ.
- The ERP's own suites on a copy: see the Kinetic note.

## Not tested
- The live database, its storage and its real rows. The edge function itself, a real login, a real download. The new words on the Documents tab in a browser. Staff screens on a phone.

## Undo
Kinetic first if it is on (its note). Then the web app of before, 3804, 3803, 3802, 3801, 3800 (`_undo.sql`), then the function of before. All of it before any undo of the ERP files. 3802_undo shows the HBLs and DOs again that 3802 took back, unless they were sent since, a newer version was sent since, or the booking has another customer now. Replaced versions are neither taken back nor shown again.
**To undo Kinetic alone, run only `3830_undo.sql` and keep the web app**: the web app of before has no new RKS portal either.

## For the owner
- On 26 Dec only 2 RKS customers had full KYC and 26 needed none. The others get a login once their papers are in. No login until the first customers are named.
- A draft is compulsory (rule 30, owner, 26 Dec): no HBL goes out before its draft was approved, on the portal or by the mail tick. An HBL uploaded early leaves the draft open for the customer. HBLs that customers already had without a draft stay with them.
- Papers of a cancelled booking stay visible to its customer (rule 31, owner, 26 Dec).
