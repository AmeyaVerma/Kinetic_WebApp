# For Release & QA: RKS customer portal (branch `claude/kinetic-portals`, SQL 3800 to 3804)

26 Dec 2026. Built and tested on local copies. Nothing of it is live. It waits for the owner's yes and for Release & QA. Rules: `docs/RKS_PORTAL_RULES.md`. Tested on the ERP branch at `fec40080`.

**It goes after the ERP branch** (`claude/compassionate-darwin-roc6f3`, SQL 3500 to 3758, already merged into this branch). 3800 stops by itself when the ERP files are not there.
**3800 to 3804 can go without the rest.** 3810 to 3830 are the Kinetic portal and have their own note (`claude-kinetic-portals.md`). Without them nothing changes for Kinetic's customers.

## What changed
- New look of the customer and agent portals (RKS and Kinetic). Customer sheet on the home page (3804).
- Pay now for one or several invoices: bank details, then the UTR. No gateway, nothing is marked paid by it. The old single call follows the same rules, so it can stay.
- Staff, Invoicing tab: "Send to customer", "Customer says paid", "Not in our bank". A proforma shows only once approved, and leaves the portal when it is changed afterwards. A Tax Invoice needs its own press.
- HBL draft: the customer approves on the portal, or staff tick "Customer confirmed on mail". Only then do we approve it. A draft with a correction waiting is replaced first. The HBL itself is not released while a draft waits for an answer or a correction. Once the HBL is issued, no draft is answered any more.
- HBL, arrival notice and DO reach the customer only on "Send to customer". The DO waits for payment. Only an Admin's early release passes it, and only for the invoices of that moment: a later one holds the DO again.
- Booking party changed on a booking: papers, drafts and answers of the old customer are taken back. Send them again. The same happens to the bookings of two parties that are merged.
- Logins: Admins only, full KYC, 5 per customer, temporary password, new password, close all, "View as" (read only). A merge that would move logins to a customer without full KYC, or over the limit, is refused.
- No statement of account on the portal (rule 21). The ERP's 3735 hides it too (owner, 26 Dec: hidden for now, decided later). To give it back, change both: `_portal_no_statement` in 3802 and the RKS condition of 3735.
- A portal login no longer gets answers from inner staff calls (what blocks closing, missing papers, open invoices of others).

## Order
1. Everything of the ERP branch, its note to the end: function `sign-document`, database, website, its switches, 3693, `analyze`.
2. 3800, 3801, 3802, 3803, 3804. Each in one transaction. After each its proof in `supabase/proofs/`: every line ends with `ok`. **3801 changes a rule on the file storage, so it needs the role that owns the storage tables**, as for the ERP files.
3. Edge function `portal-login-create`. It has to be there before the web app.
4. The web app.
Try first with one login, then mark it as a test login: add, sign in with the temporary password, change it, View as, answer a draft, send a paper, open a PDF, close.

If the ERP and this go in one evening, the website is built once from this branch: ERP database files, 3800 to 3804, both functions, the website, then the ERP's switch files and 3693. This order was not rehearsed; the plain one above was.

## Tested
- `bash tests/kinetic/kl-portal-db.sh <local copy up to 3758>`: 3800 to 3804 alone with default settings: proofs, a second run stops, undo in reverse gives the same database back. 58 cases as customer and staff. The ERP's code is still in all 41 functions we change.
- `bash tests/portal/pay-db.sh`: 173 checks. `node tests/portal/run.mjs`. Types, lint, build and all 72 offline suites of `scripts/test-release.mjs --quick`.
- `bash tests/portal/portal-answers-db.sh <same copy>`: no login reads a planted secret (MBL, agent, vendor, our notes). RKS staff read the same as before, but for the calls that are meant to differ.
- The ERP's own suites on a copy: see the Kinetic note.

## Not tested
- The live database, its storage and its real rows. The edge function itself, a real login, a real download. Staff screens on a phone.

## Undo
Kinetic first if it is on (its note). Then the web app of before, 3804, 3803, 3802, 3801, 3800 (`_undo.sql`), then the function of before. All of it before any undo of the ERP files.

## For the owner
- On 26 Dec only 2 RKS customers had full KYC and 26 needed none. The others get a login once their papers are in. No login until the first customers are named.
- An HBL without any draft may still be sent. Should a draft always come first?
- Papers of a cancelled booking stay visible to its customer. Is that right?
